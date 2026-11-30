import { type Request, Router } from "express";
import { z } from "zod";
import { isDatabaseError, pool, teamExists } from "../db.js";
import { idSchema, sendValidationError } from "../validation.js";

export const sprintsRouter = Router({ mergeParams: true });

const createSprintSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
    startDate: z.iso.date("Use the format YYYY-MM-DD"),
    endDate: z.iso.date("Use the format YYYY-MM-DD"),
  })
  // Dates in YYYY-MM-DD form sort correctly as text, so a string comparison is enough.
  .refine((sprint) => sprint.endDate >= sprint.startDate, {
    message: "End date cannot be before the start date",
    path: ["endDate"],
  });

type TeamParams = {
  teamId: string;
};

type SprintRow = {
  id: number;
  team_id: number;
  name: string;
  start_date: string;
  end_date: string;
};

// to_char keeps DATE columns as plain "YYYY-MM-DD" text (no time zone shift).
const SPRINT_QUERY = `
  SELECT
    id,
    team_id,
    name,
    to_char(start_date, 'YYYY-MM-DD') AS start_date,
    to_char(end_date, 'YYYY-MM-DD') AS end_date
  FROM sprints
`;

function toSprint(row: SprintRow) {
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    startDate: row.start_date,
    endDate: row.end_date,
  };
}

sprintsRouter.post("/", async (req: Request<TeamParams>, res) => {
  const teamId = idSchema.safeParse(req.params.teamId);
  if (!teamId.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }

  const result = createSprintSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }
  const { name, startDate, endDate } = result.data;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock the team row so two requests cannot both add overlapping sprints at the same time.
    const team = await client.query("SELECT id FROM teams WHERE id = $1 FOR UPDATE", [teamId.data]);
    if (team.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Team not found" });
      return;
    }

    // Two date ranges overlap when each one starts on or before the day the other one ends.
    const overlapping = await client.query<SprintRow>(
      SPRINT_QUERY +
        " WHERE team_id = $1 AND start_date <= $3 AND end_date >= $2 ORDER BY start_date LIMIT 1",
      [teamId.data, startDate, endDate],
    );
    if (overlapping.rows.length > 0) {
      await client.query("ROLLBACK");
      res.status(409).json({
        error: "This sprint overlaps another sprint of this team",
        overlapsWith: toSprint(overlapping.rows[0]),
      });
      return;
    }

    const inserted = await client.query<{ id: number }>(
      "INSERT INTO sprints (team_id, name, start_date, end_date) VALUES ($1, $2, $3, $4) RETURNING id",
      [teamId.data, name, startDate, endDate],
    );
    const { rows } = await client.query<SprintRow>(SPRINT_QUERY + " WHERE id = $1", [
      inserted.rows[0].id,
    ]);

    await client.query("COMMIT");
    res.status(201).json(toSprint(rows[0]));
  } catch (error) {
    await client.query("ROLLBACK");
    if (isDatabaseError(error, "23505")) {
      res.status(409).json({ error: "This team already has a sprint with this name" });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
});

sprintsRouter.get("/", async (req: Request<TeamParams>, res) => {
  const teamId = idSchema.safeParse(req.params.teamId);
  if (!teamId.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }

  if (!(await teamExists(teamId.data))) {
    res.status(404).json({ error: "Team not found" });
    return;
  }

  const { rows } = await pool.query<SprintRow>(
    SPRINT_QUERY + " WHERE team_id = $1 ORDER BY start_date",
    [teamId.data],
  );
  res.json(rows.map(toSprint));
});