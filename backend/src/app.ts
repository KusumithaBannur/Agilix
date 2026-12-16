import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import { pool } from "./db.js";
import { requireAuth, requireTeamOwner } from "./guards.js";
import { logger, requestLogger } from "./logger.js";
import { authRouter } from "./routes/auth.js";
import { membersRouter } from "./routes/members.js";
import { plansRouter } from "./routes/plans.js";
import { skillsRouter } from "./routes/skills.js";
import { sprintsRouter } from "./routes/sprints.js";
import { tasksRouter } from "./routes/tasks.js";
import { teamsRouter } from "./routes/teams.js";

export const app = express();

// First, so every request gets an id and a log line, even one with invalid JSON.
app.use(requestLogger);
app.use(express.json());
app.use(cookieParser()); // fills req.cookies, where the session token is

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "ok" });
  } catch (error) {
    logger.error("Database check failed", { error });
    res.status(503).json({ status: "error", database: "unreachable" });
  }
});

// Open to everyone: register, log in, log out (and /me, which checks the session itself).
app.use("/api/auth", authRouter);

// Order matters: everything below this line needs a logged-in user...
app.use("/api", requireAuth);
// ...and every /api/teams/:teamId/... route also needs the team to belong to that user.
app.use("/api/teams/:teamId", requireTeamOwner);

app.use("/api/teams", teamsRouter);
app.use("/api/teams/:teamId/members", membersRouter);
app.use("/api/teams/:teamId/tasks", tasksRouter);
app.use("/api/teams/:teamId/sprints", sprintsRouter);
app.use("/api/teams/:teamId/sprints/:sprintId/plan", plansRouter);
app.use("/api/skills", skillsRouter);

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof SyntaxError && "body" in error) {
    res.status(400).json({ error: "Request body is not valid JSON" });
    return;
  }
  logger.error("Unexpected error", { error });
  res.status(500).json({ error: "Something went wrong" });
});