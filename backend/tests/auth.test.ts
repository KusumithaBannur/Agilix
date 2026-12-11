import { SignJWT } from "jose";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { hashPassword, verifyPassword } from "../src/auth.js";
import { pool } from "../src/db.js";
import { api, registerUser, resetDatabase, TEST_PASSWORD } from "./helpers.js";

beforeEach(resetDatabase);

// A browser (or test agent) that has not logged in.
const guest = () => request(app);

function sessionCookieOf(res: request.Response): string {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  const cookie = cookies.find((c) => c.startsWith("session="));
  if (!cookie) {
    throw new Error("No session cookie was set");
  }
  return cookie;
}

describe("password hashing", () => {
  it("never stores the password, and gives the same password a different hash each time", async () => {
    const first = await hashPassword("my secret password");
    const second = await hashPassword("my secret password");

    expect(first).not.toContain("my secret password");
    expect(first).toMatch(/^scrypt\$/);
    expect(first).not.toBe(second); // a new random salt every time
    expect(await verifyPassword("my secret password", first)).toBe(true);
    expect(await verifyPassword("my secret passworD", first)).toBe(false);
  });
});

describe("POST /api/auth/register", () => {
  it("creates the account, logs it in, and stores only a hash of the password", async () => {
    // When someone registers (with spaces and capitals in the email)
    const res = await guest()
      .post("/api/auth/register")
      .send({ email: "  Priya@Example.com ", password: TEST_PASSWORD });

    // Then the account is created with a cleaned-up email
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: expect.any(Number), email: "priya@example.com" });

    // And the browser gets a session cookie that page scripts cannot read
    const cookie = sessionCookieOf(res);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Path=/api");

    // And the database holds a hash, not the password
    const { rows } = await pool.query("SELECT password_hash FROM users WHERE id = $1", [res.body.id]);
    expect(rows[0].password_hash).not.toContain(TEST_PASSWORD);
  });

  it("refuses a password shorter than 8 characters", async () => {
    const res = await guest()
      .post("/api/auth/register")
      .send({ email: "priya@example.com", password: "short" });

    expect(res.status).toBe(400);
    expect(res.body.details).toContainEqual(expect.objectContaining({ field: "password" }));
  });

  it("refuses an email that is not an email address", async () => {
    const res = await guest()
      .post("/api/auth/register")
      .send({ email: "priya", password: TEST_PASSWORD });

    expect(res.status).toBe(400);
    expect(res.body.details).toContainEqual(expect.objectContaining({ field: "email" }));
  });

  it("refuses a second account with the same email, whatever its capitals", async () => {
    // Given owner@example.com is already registered (by resetDatabase)

    // When someone registers it again in capitals
    const res = await guest()
      .post("/api/auth/register")
      .send({ email: "OWNER@example.com", password: "another-password" });

    // Then it is a conflict
    expect(res.status).toBe(409);
  });
});

describe("POST /api/auth/login", () => {
  it("logs in with the right password", async () => {
    const res = await guest()
      .post("/api/auth/login")
      .send({ email: "owner@example.com", password: TEST_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: expect.any(Number), email: "owner@example.com" });
    expect(sessionCookieOf(res)).toContain("HttpOnly");
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    // When we try a wrong password, and then an email that has no account
    const wrongPassword = await guest()
      .post("/api/auth/login")
      .send({ email: "owner@example.com", password: "wrong-password" });
    const unknownEmail = await guest()
      .post("/api/auth/login")
      .send({ email: "nobody@example.com", password: TEST_PASSWORD });

    // Then both are refused in exactly the same way, so the answer does not reveal
    // which emails have accounts
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(wrongPassword.headers["set-cookie"]).toBeUndefined();
  });
});

describe("sessions", () => {
  it("knows who is logged in, until they log out", async () => {
    // Given a logged-in user
    const me = await api.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.email).toBe("owner@example.com");

    // When they log out
    const logout = await api.post("/api/auth/logout");
    expect(logout.status).toBe(204);

    // Then they are no longer logged in
    expect((await api.get("/api/auth/me")).status).toBe(401);
    expect((await api.get("/api/teams")).status).toBe(401);
  });

  it("refuses every team and skill route without a session, but keeps health open", async () => {
    expect((await guest().get("/api/teams")).status).toBe(401);
    expect((await guest().post("/api/teams").send({ name: "Alpha", hoursPerPoint: 2 })).status).toBe(401);
    expect((await guest().get("/api/teams/1/sprints")).status).toBe(401);
    expect((await guest().get("/api/skills")).status).toBe(401);
    expect((await guest().get("/api/health")).status).toBe(200);
  });

  it("refuses a token that was changed, signed with another key, or has expired", async () => {
    // Given a real token for the owner
    const login = await guest()
      .post("/api/auth/login")
      .send({ email: "owner@example.com", password: TEST_PASSWORD });
    const token = sessionCookieOf(login).split(";")[0].slice("session=".length);
    const [header, , signature] = token.split(".");
    const sendWith = (value: string) => guest().get("/api/teams").set("Cookie", `session=${value}`);

    // Then the real token works
    expect((await sendWith(token)).status).toBe(200);

    // But a token whose user id was changed to another user's does not
    const otherBody = Buffer.from(JSON.stringify({ sub: "999999" })).toString("base64url");
    expect((await sendWith(`${header}.${otherBody}.${signature}`)).status).toBe(401);

    // Nor one signed with a key the attacker made up
    const forged = await new SignJWT()
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("1")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("a-key-the-attacker-made-up-0123456789"));
    expect((await sendWith(forged)).status).toBe(401);

    // Nor a correctly signed one that has expired
    const expired = await new SignJWT()
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(login.body.id))
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(process.env.JWT_SECRET));
    expect((await sendWith(expired)).status).toBe(401);

    // Nor an unsigned one ("alg": "none")
    const none = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ sub: String(login.body.id) })).toString("base64url");
    expect((await sendWith(`${none}.${body}.`)).status).toBe(401);
  });

  it("logs out a session whose account was deleted", async () => {
    // Given a user who is logged in, and whose account is then deleted
    const agent = await registerUser("leaver@example.com");
    await pool.query("DELETE FROM users WHERE email = 'leaver@example.com'");

    // Then /me no longer accepts them
    expect((await agent.get("/api/auth/me")).status).toBe(401);
  });
});
