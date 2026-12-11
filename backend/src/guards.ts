import type { NextFunction, Request, Response } from "express";
import { readToken, SESSION_COOKIE } from "./auth.js";
import { pool } from "./db.js";
import { idSchema } from "./validation.js";

// Lets routes read req.userId once requireAuth has run.
declare global {
  namespace Express {
    interface Request {
      userId?: number;
    }
  }
}

/** The logged-in user. Only for routes behind requireAuth. */
export function userIdOf(req: Request): number {
  if (req.userId === undefined) {
    throw new Error("requireAuth must run before this route");
  }
  return req.userId;
}

/** Authentication: who is this? Refuses the request unless it has a valid session cookie. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  const userId = typeof token === "string" ? await readToken(token) : null;
  if (userId === null) {
    res.status(401).json({ error: "Log in to continue" });
    return;
  }
  req.userId = userId;
  next();
}

/**
 * Authorization: may this user use this team? Runs before every /api/teams/:teamId/... route.
 * Another user's team gets the same 404 as a team that does not exist, so nobody can find
 * out which team ids are in use.
 */
export async function requireTeamOwner(
  req: Request<{ teamId: string }>,
  res: Response,
  next: NextFunction,
) {
  const teamId = idSchema.safeParse(req.params.teamId);
  if (!teamId.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }
  const { rowCount } = await pool.query("SELECT 1 FROM teams WHERE id = $1 AND owner_id = $2", [
    teamId.data,
    userIdOf(req),
  ]);
  if (rowCount === 0) {
    res.status(404).json({ error: "Team not found" });
    return;
  }
  next();
}