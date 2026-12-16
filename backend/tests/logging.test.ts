import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { logger, logOutput } from "../src/logger.js";
import { startFakeOptimizer } from "./fakeOptimizer.js";
import { api, createTeam, resetDatabase, TEST_PASSWORD } from "./helpers.js";

let optimizer: Awaited<ReturnType<typeof startFakeOptimizer>>;
let raw: string[] = [];
const lines = () => raw.map((line) => JSON.parse(line));

beforeAll(async () => {
  optimizer = await startFakeOptimizer();
});

afterAll(async () => {
  await optimizer.close();
});

beforeEach(async () => {
  await resetDatabase();
  optimizer.reset();
  process.env.OPTIMIZER_URL = optimizer.url;
  raw = [];
  logOutput.write = (line) => raw.push(line);
});

afterEach(() => {
  logOutput.write = () => {};
});

describe("request logging", () => {
  it("logs one JSON line per request, with an id that is also sent back", async () => {
    const team = await createTeam("Alpha");
    raw = [];

    const res = await api.get(`/api/teams/${team.id}/tasks?search=secret-query`).expect(200);

    const requestId = res.headers["x-request-id"];
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(lines()).toHaveLength(1);
    const [line] = lines();
    expect(line).toMatchObject({
      level: "info",
      service: "backend",
      msg: "request",
      requestId,
      method: "GET",
      path: `/api/teams/${team.id}/tasks`,
      status: 200,
      userId: expect.any(Number),
    });
    expect(line.durationMs).toBeGreaterThanOrEqual(0);
    expect(new Date(line.time).toString()).not.toBe("Invalid Date");
    // The query string is left out: it could contain anything.
    expect(raw.join()).not.toContain("secret-query");
  });

  it("never logs passwords, cookies or request bodies", async () => {
    raw = [];
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "owner@example.com", password: TEST_PASSWORD })
      .expect(200);

    const cookie = String(res.headers["set-cookie"]);
    const token = cookie.split(";")[0].split("=")[1];
    expect(lines()[0]).toMatchObject({ path: "/api/auth/login", status: 200 });
    expect(raw.join()).not.toContain(TEST_PASSWORD);
    expect(raw.join()).not.toContain("owner@example.com");
    expect(raw.join()).not.toContain(token);
  });

  it("reuses a request id from the caller, but replaces one that looks wrong", async () => {
    const good = await request(app).get("/api/teams").set("X-Request-Id", "from-proxy_123");
    const bad = await request(app).get("/api/teams").set("X-Request-Id", "has spaces; and more");
    const long = await request(app).get("/api/teams").set("X-Request-Id", "a".repeat(101));

    expect(good.headers["x-request-id"]).toBe("from-proxy_123");
    expect(bad.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(long.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    // Not logged in: logged with the status, and without a user.
    expect(lines()[0]).toMatchObject({ requestId: "from-proxy_123", status: 401 });
    expect(lines()[0].userId).toBeUndefined();
  });

  it("does not log successful health checks", async () => {
    await request(app).get("/api/health").expect(200);

    expect(raw).toEqual([]);
  });

  it("tags problems with the request's id and sends the same id to the optimizer", async () => {
    const team = await createTeam("Alpha");
    optimizer.answerWith(() => ({ status: 500, body: { detail: "boom" } }));
    raw = [];

    const res = await api.post(`/api/teams/${team.id}/tasks/estimate`).send({ title: "Login page" });

    expect(res.status).toBe(502);
    const requestId = res.headers["x-request-id"];
    expect(optimizer.requestIds).toEqual([requestId]);
    expect(lines()).toEqual([
      expect.objectContaining({ level: "error", msg: "Story point model problem", requestId }),
      // 5xx means something failed on our side, so the request line is an error too.
      expect.objectContaining({ level: "error", msg: "request", requestId, status: 502 }),
    ]);
  });

  it("also logs a request whose body is not valid JSON", async () => {
    raw = [];

    const res = await request(app)
      .post("/api/teams")
      .set("Content-Type", "application/json")
      .send("{bad")
      .expect(400);

    expect(lines()).toEqual([
      expect.objectContaining({ requestId: res.headers["x-request-id"], level: "info", status: 400 }),
    ]);
  });

  it("logs an error with its message and stack trace, not as {}", () => {
    logger.error("Unexpected error", { error: new Error("boom") });

    const [line] = lines();
    expect(line).toMatchObject({ level: "error", msg: "Unexpected error", error: { message: "boom" } });
    expect(line.error.stack).toContain("logging.test.ts");
    // Not inside a request: no request id.
    expect(line.requestId).toBeUndefined();
  });
});
