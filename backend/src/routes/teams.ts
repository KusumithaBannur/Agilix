import { Router } from "express";
import { z } from "zod";
import { isDatabaseError, pool } from "../db.js";
import { userIdOf } from "../guards.js";
import { idSchema, sendValidationError } from "../validation.js";

export const teamsRouter = Router();

const createTeamSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
  hoursPerPoint: z.number().positive("Must be more than 0").max(999.99, "Must be 999.99 or less"),
});

type TeamRow = {
  id: number;
  name: string;
  hours_per_point: string;
};

function toTeam(row: TeamRow) {
  return {
    id: row.id,
    name: row.name,
    hoursPerPoint: Number(row.hours_per_point),
  };
}

teamsRouter.post("/", async (req, res) => {
  const result = createTeamSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }

  const { name, hoursPerPoint } = result.data;

  try {
    const { rows } = await pool.query<TeamRow>(
      `INSERT INTO teams (owner_id, name, hours_per_point) VALUES ($1, $2, $3)
       RETURNING id, name, hours_per_point`,
      [userIdOf(req), name, hoursPerPoint],
    );
    res.status(201).json(toTeam(rows[0]));
  } catch (error) {
    if (isDatabaseError(error, "23505")) {
      res.status(409).json({ error: "You already have a team with this name" });
      return;
    }
    throw error;
  }
});

// Only the logged-in user's own teams.
teamsRouter.get("/", async (req, res) => {
  const { rows } = await pool.query<TeamRow>(
    "SELECT id, name, hours_per_point FROM teams WHERE owner_id = $1 ORDER BY id",
    [userIdOf(req)],
  );
  res.json(rows.map(toTeam));
});

teamsRouter.get("/:id", async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }

  // requireTeamOwner has already checked the owner; checking again here costs nothing and
  // keeps this route safe even if it is ever mounted without that guard.
  const { rows } = await pool.query<TeamRow>(
    "SELECT id, name, hours_per_point FROM teams WHERE id = $1 AND owner_id = $2",
    [id.data, userIdOf(req)],
  );

  if (rows.length === 0) {
    res.status(404).json({ error: "Team not found" });
    return;
  }

  res.json(toTeam(rows[0]));
});