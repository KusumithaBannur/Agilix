import { type Response, Router } from "express";
import { z } from "zod";
import {
  createToken,
  hashPassword,
  SESSION_COOKIE,
  SESSION_MAX_AGE_MS,
  sessionCookie,
  verifyPassword,
} from "../auth.js";
import { isDatabaseError, pool } from "../db.js";
import { requireAuth, userIdOf } from "../guards.js";
import { sendValidationError } from "../validation.js";

export const authRouter = Router();

// Emails are stored in lower case, so "Priya@x.com" and "priya@x.com" are the same account.
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Email is too long")
  .pipe(z.email("Enter a valid email address"));

const registerSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(8, "Use at least 8 characters")
    .max(128, "Use at most 128 characters"),
});

// Logging in does not repeat the password rules: a wrong password just gets "wrong".
const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(128, "Use at most 128 characters"),
});

type UserRow = {
  id: number;
  email: string;
};

async function startSession(res: Response, userId: number) {
  res.cookie(SESSION_COOKIE, await createToken(userId), {
    ...sessionCookie,
    maxAge: SESSION_MAX_AGE_MS,
  });
}

// Checked against when the email is unknown, so a wrong email takes as long as a wrong
// password and the response time does not reveal which emails have accounts.
const dummyHash = hashPassword("not-a-real-password");

authRouter.post("/register", async (req, res) => {
  const result = registerSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }
  const { email, password } = result.data;

  try {
    const { rows } = await pool.query<UserRow>(
      "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email",
      [email, await hashPassword(password)],
    );
    await startSession(res, rows[0].id);
    res.status(201).json(rows[0]);
  } catch (error) {
    if (isDatabaseError(error, "23505")) {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    throw error;
  }
});

authRouter.post("/login", async (req, res) => {
  const result = loginSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }
  const { email, password } = result.data;

  const { rows } = await pool.query<UserRow & { password_hash: string }>(
    "SELECT id, email, password_hash FROM users WHERE email = $1",
    [email],
  );
  const user = rows[0];
  const passwordOk = await verifyPassword(password, user?.password_hash ?? (await dummyHash));

  // The same message for both cases: it does not say whether the email has an account.
  if (!user || !passwordOk) {
    res.status(401).json({ error: "Wrong email or password" });
    return;
  }

  await startSession(res, user.id);
  res.json({ id: user.id, email: user.email });
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(SESSION_COOKIE, sessionCookie);
  res.status(204).end();
});

/** Who is logged in. The page calls this on start-up to decide between login and the app. */
authRouter.get("/me", requireAuth, async (req, res) => {
  const { rows } = await pool.query<UserRow>("SELECT id, email FROM users WHERE id = $1", [
    userIdOf(req),
  ]);
  if (rows.length === 0) {
    // A valid token for an account that was deleted.
    res.clearCookie(SESSION_COOKIE, sessionCookie);
    res.status(401).json({ error: "Log in to continue" });
    return;
  }
  res.json(rows[0]);
});