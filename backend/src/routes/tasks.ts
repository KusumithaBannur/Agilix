import { type Request, type Response, Router } from "express";
import { z } from "zod";
import { isDatabaseError, ownsSkills, pool, teamExists } from "../db.js";
import { findPath, type Edge } from "../graph.js";
import { userIdOf } from "../guards.js";
import { logger } from "../logger.js";
import {
  callEstimator,
  type EstimateResponse,
  OptimizerFailedError,
  OptimizerUnavailableError,
} from "../optimizer.js";
import { idSchema, sendValidationError } from "../validation.js";

export const tasksRouter = Router({ mergeParams: true });

// The optional fields also accept null, which means "none" (no deadline, no estimate...).
const taskFields = {
  title: z.string().trim().min(1, "Title is required").max(200, "Title is too long"),
  description: z.string().trim().max(5000, "Description is too long").nullish(),
  priority: z.number().int().min(1, "Priority is 1 to 4").max(4, "Priority is 1 to 4"),
  deadline: z.iso.date("Use the format YYYY-MM-DD").nullish(),
  storyPoints: z.number().int().positive("Must be more than 0").max(100, "Must be 100 or less").nullish(),
  requiredSkillId: idSchema.nullish(),
  dependsOn: z.array(idSchema).max(50, "Too many dependencies"),
};

const createTaskSchema = z.object({
  ...taskFields,
  dependsOn: taskFields.dependsOn.default([]),
});

// When editing, every field is optional: a field that is left out keeps its value, and null
// clears it. dependsOn, if sent, replaces all of the task's dependencies.
const updateTaskSchema = z
  .object(taskFields)
  .partial()
  .refine((task) => Object.values(task).some((value) => value !== undefined), {
    message: "Send at least one field to change",
  });

// Field name in the API -> column in the tasks table. Only these columns can be updated.
const COLUMNS = {
  title: "title",
  description: "description",
  priority: "priority",
  deadline: "deadline",
  storyPoints: "story_points",
  requiredSkillId: "required_skill_id",
} as const;

// Suggesting story points only needs the text of the task, so it also works before saving.
const estimateSchema = z.object({
  title: taskFields.title,
  description: taskFields.description,
});

const addDependencySchema = z.object({
  dependsOnTaskId: idSchema,
});

type TeamParams = {
  teamId: string;
};

type TaskParams = TeamParams & {
  taskId: string;
};

type DependencyParams = TaskParams & {
  dependsOnTaskId: string;
};

type TaskRow = {
  id: number;
  team_id: number;
  title: string;
  description: string | null;
  priority: number;
  deadline: string | null;
  story_points: number | null;
  required_skill_id: number | null;
  depends_on: number[];
};

const TASK_QUERY = `
  SELECT
    t.id,
    t.team_id,
    t.title,
    t.description,
    t.priority,
    to_char(t.deadline, 'YYYY-MM-DD') AS deadline,
    t.story_points,
    t.required_skill_id,
    COALESCE(
      (SELECT array_agg(d.depends_on_task_id ORDER BY d.depends_on_task_id)
       FROM task_dependencies d
       WHERE d.task_id = t.id),
      '{}'
    ) AS depends_on
  FROM tasks t
`;

function toTask(row: TaskRow) {
  return {
    id: row.id,
    teamId: row.team_id,
    title: row.title,
    description: row.description,
    priority: row.priority,
    deadline: row.deadline,
    storyPoints: row.story_points,
    requiredSkillId: row.required_skill_id,
    dependsOn: row.depends_on,
  };
}

function parseTeamId(req: Request<TeamParams>) {
  return idSchema.safeParse(req.params.teamId);
}

// Suggests story points from the task's title and description, scaled to the story points
// this team has already given its tasks. The model runs in the Python optimizer service.
tasksRouter.post("/estimate", async (req: Request<TeamParams>, res) => {
  const teamId = parseTeamId(req);
  if (!teamId.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }

  const result = estimateSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }

  const points = await pool.query<{ story_points: number }>(
    "SELECT story_points FROM tasks WHERE team_id = $1 AND story_points IS NOT NULL",
    [teamId.data],
  );

  let estimate: EstimateResponse;
  try {
    estimate = await callEstimator({
      title: result.data.title,
      description: result.data.description ?? null,
      teamStoryPoints: points.rows.map((row) => row.story_points),
    });
  } catch (error) {
    if (error instanceof OptimizerUnavailableError) {
      logger.error("Story point model problem", { error: error.message });
      res.status(503).json({ error: "The optimizer is not reachable. Start it and try again." });
      return;
    }
    if (error instanceof OptimizerFailedError && error.status === 503) {
      logger.error("Story point model problem", { error: error.message });
      res.status(503).json({
        error: "Story point suggestions are not set up yet: the model has not been trained.",
      });
      return;
    }
    if (error instanceof OptimizerFailedError) {
      logger.error("Story point model problem", { error: error.message });
      res.status(502).json({ error: "Could not suggest story points" });
      return;
    }
    throw error;
  }

  res.json(estimate);
});

tasksRouter.post("/", async (req: Request<TeamParams>, res) => {
  const teamId = parseTeamId(req);
  if (!teamId.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }

  const result = createTaskSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }

  if (!(await teamExists(teamId.data))) {
    res.status(404).json({ error: "Team not found" });
    return;
  }

  const task = result.data;
  const dependsOn = [...new Set(task.dependsOn)];
  
  // Skills belong to a user: another user's skill counts as one that does not exist.
  if (task.requiredSkillId != null && !(await ownsSkills(userIdOf(req), [task.requiredSkillId]))) {
    res.status(400).json({ error: "Required skill does not exist" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (dependsOn.length > 0) {
      const found = await client.query(
        "SELECT id FROM tasks WHERE team_id = $1 AND id = ANY($2::int[])",
        [teamId.data, dependsOn],
      );
      if (found.rowCount !== dependsOn.length) {
        await client.query("ROLLBACK");
        res.status(400).json({ error: "dependsOn contains tasks that are not in this team" });
        return;
      }
    }

    const inserted = await client.query<{ id: number }>(
      `INSERT INTO tasks
         (team_id, title, description, priority, deadline, story_points, required_skill_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        teamId.data,
        task.title,
        task.description ?? null,
        task.priority,
        task.deadline ?? null,
        task.storyPoints ?? null,
        task.requiredSkillId ?? null,
      ],
    );
    const taskId = inserted.rows[0].id;

    if (dependsOn.length > 0) {
      await client.query(
        "INSERT INTO task_dependencies (task_id, depends_on_task_id) SELECT $1, unnest($2::int[])",
        [taskId, dependsOn],
      );
    }

    const { rows } = await client.query<TaskRow>(TASK_QUERY + " WHERE t.id = $1", [taskId]);

    await client.query("COMMIT");
    res.status(201).json(toTask(rows[0]));
  } catch (error) {
    await client.query("ROLLBACK");
    if (isDatabaseError(error, "23503") && error.constraint === "tasks_required_skill_id_fkey") {
      res.status(400).json({ error: "Required skill does not exist" });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
});

tasksRouter.get("/", async (req: Request<TeamParams>, res) => {
  const teamId = parseTeamId(req);
  if (!teamId.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }

  if (!(await teamExists(teamId.data))) {
    res.status(404).json({ error: "Team not found" });
    return;
  }

  const { rows } = await pool.query<TaskRow>(
    TASK_QUERY + " WHERE t.team_id = $1 ORDER BY t.priority, t.id",
    [teamId.data],
  );
  res.json(rows.map(toTask));
});

tasksRouter.post("/:taskId/dependencies", async (req: Request<TaskParams>, res) => {
  const teamId = parseTeamId(req);
  const taskId = idSchema.safeParse(req.params.taskId);
  if (!teamId.success || !taskId.success) {
    res.status(400).json({ error: "Team id and task id must be positive whole numbers" });
    return;
  }

  const result = addDependencySchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }
  const dependsOnTaskId = result.data.dependsOnTaskId;

  if (dependsOnTaskId === taskId.data) {
    res.status(400).json({ error: "A task cannot depend on itself" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock the team row so two requests cannot add dependencies to this team at the same time.
    const team = await client.query("SELECT id FROM teams WHERE id = $1 FOR UPDATE", [teamId.data]);
    if (team.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Team not found" });
      return;
    }

    const found = await client.query<{ id: number }>(
      "SELECT id FROM tasks WHERE team_id = $1 AND id = ANY($2::int[])",
      [teamId.data, [taskId.data, dependsOnTaskId]],
    );
    const foundIds = found.rows.map((row) => row.id);
    if (!foundIds.includes(taskId.data)) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Task not found" });
      return;
    }
    if (!foundIds.includes(dependsOnTaskId)) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "dependsOnTaskId is not a task in this team" });
      return;
    }

    const { rows: edges } = await client.query<Edge>(
      `SELECT d.task_id AS "from", d.depends_on_task_id AS "to"
       FROM task_dependencies d
       JOIN tasks t ON t.id = d.task_id
       WHERE t.team_id = $1`,
      [teamId.data],
    );

    // Adding "task depends on X" makes a loop if X already depends (directly or indirectly) on task.
    const path = findPath(edges, dependsOnTaskId, taskId.data);
    if (path) {
      await client.query("ROLLBACK");
      res.status(409).json({
        error: "This would create a dependency loop",
        loop: [taskId.data, ...path],
      });
      return;
    }

    const inserted = await client.query(
      `INSERT INTO task_dependencies (task_id, depends_on_task_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [taskId.data, dependsOnTaskId],
    );

    await client.query("COMMIT");
    res.status(inserted.rowCount === 1 ? 201 : 200).json({
      taskId: taskId.data,
      dependsOnTaskId,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

tasksRouter.delete(
  "/:taskId/dependencies/:dependsOnTaskId",
  async (req: Request<DependencyParams>, res) => {
    const teamId = parseTeamId(req);
    const taskId = idSchema.safeParse(req.params.taskId);
    const dependsOnTaskId = idSchema.safeParse(req.params.dependsOnTaskId);
    if (!teamId.success || !taskId.success || !dependsOnTaskId.success) {
      res.status(400).json({ error: "Ids must be positive whole numbers" });
      return;
    }

    const deleted = await pool.query(
      `DELETE FROM task_dependencies d
       USING tasks t
       WHERE t.id = d.task_id
         AND t.team_id = $1
         AND d.task_id = $2
         AND d.depends_on_task_id = $3`,
      [teamId.data, taskId.data, dependsOnTaskId.data],
    );

    if (deleted.rowCount === 0) {
      res.status(404).json({ error: "Dependency not found" });
      return;
    }

    res.status(204).end();
  },
);

function parseTaskIds(req: Request<TaskParams>, res: Response) {
  const teamId = parseTeamId(req);
  const taskId = idSchema.safeParse(req.params.taskId);
  if (!teamId.success || !taskId.success) {
    res.status(400).json({ error: "Team id and task id must be positive whole numbers" });
    return null;
  }
  return { teamId: teamId.data, taskId: taskId.data };
}

tasksRouter.patch("/:taskId", async (req: Request<TaskParams>, res) => {
  const ids = parseTaskIds(req, res);
  if (!ids) {
    return;
  }

  const result = updateTaskSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }
  const changes = result.data;
  const dependsOn = changes.dependsOn && [...new Set(changes.dependsOn)];

  if (changes.requiredSkillId != null && !(await ownsSkills(userIdOf(req), [changes.requiredSkillId]))) {
    res.status(400).json({ error: "Required skill does not exist" });
    return;
  }
  if (dependsOn?.includes(ids.taskId)) {
    res.status(400).json({ error: "A task cannot depend on itself" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock the team row, like adding a dependency does, so two changes to this team's
    // dependencies cannot run at the same time and together make a loop.
    await client.query("SELECT id FROM teams WHERE id = $1 FOR UPDATE", [ids.teamId]);

    const found = await client.query("SELECT 1 FROM tasks WHERE id = $1 AND team_id = $2", [
      ids.taskId,
      ids.teamId,
    ]);
    if (found.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Task not found" });
      return;
    }

    // Only the fields that were sent. Column names come from COLUMNS, never from the request,
    // and the values are parameters ($2, $3...), so this is still safe from SQL injection.
    const sets: string[] = [];
    const values: unknown[] = [ids.taskId];
    for (const [field, column] of Object.entries(COLUMNS)) {
      const value = changes[field as keyof typeof COLUMNS];
      if (value !== undefined) {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      }
    }
    if (sets.length > 0) {
      await client.query(`UPDATE tasks SET ${sets.join(", ")} WHERE id = $1`, values);
    }

    if (dependsOn) {
      if (dependsOn.length > 0) {
        const inTeam = await client.query(
          "SELECT id FROM tasks WHERE team_id = $1 AND id = ANY($2::int[])",
          [ids.teamId, dependsOn],
        );
        if (inTeam.rowCount !== dependsOn.length) {
          await client.query("ROLLBACK");
          res.status(400).json({ error: "dependsOn contains tasks that are not in this team" });
          return;
        }
      }

      // The team's other dependencies: everything except this task's own (which are replaced).
      const { rows: edges } = await client.query<Edge>(
        `SELECT d.task_id AS "from", d.depends_on_task_id AS "to"
         FROM task_dependencies d
         JOIN tasks t ON t.id = d.task_id
         WHERE t.team_id = $1 AND d.task_id <> $2`,
        [ids.teamId, ids.taskId],
      );
      // "task depends on X" makes a loop if X already leads back to task.
      for (const target of dependsOn) {
        const path = findPath(edges, target, ids.taskId);
        if (path) {
          await client.query("ROLLBACK");
          res.status(409).json({ error: "This would create a dependency loop", loop: [ids.taskId, ...path] });
          return;
        }
      }

      await client.query("DELETE FROM task_dependencies WHERE task_id = $1", [ids.taskId]);
      if (dependsOn.length > 0) {
        await client.query(
          "INSERT INTO task_dependencies (task_id, depends_on_task_id) SELECT $1, unnest($2::int[])",
          [ids.taskId, dependsOn],
        );
      }
    }

    const { rows } = await client.query<TaskRow>(TASK_QUERY + " WHERE t.id = $1", [ids.taskId]);

    await client.query("COMMIT");
    res.json(toTask(rows[0]));
  } catch (error) {
    await client.query("ROLLBACK");
    if (isDatabaseError(error, "23503") && error.constraint === "tasks_required_skill_id_fkey") {
      res.status(400).json({ error: "Required skill does not exist" });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
});

// Also removes its dependencies (both ways) and its place in any sprint plan
// (ON DELETE CASCADE). Tasks that depended on it no longer wait for it.
tasksRouter.delete("/:taskId", async (req: Request<TaskParams>, res) => {
  const ids = parseTaskIds(req, res);
  if (!ids) {
    return;
  }

  const { rowCount } = await pool.query("DELETE FROM tasks WHERE id = $1 AND team_id = $2", [
    ids.taskId,
    ids.teamId,
  ]);
  if (rowCount === 0) {
    res.status(404).json({ error: "Task not found" });
    return;
  }
  res.status(204).end();
});
