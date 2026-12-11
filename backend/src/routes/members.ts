import { type Request, type Response, Router } from "express";
import { z } from "zod";
import { isDatabaseError, ownsSkills, pool, teamExists } from "../db.js";
import { userIdOf } from "../guards.js";
import { idSchema, sendValidationError } from "../validation.js";

export const membersRouter = Router({ mergeParams: true });

const memberFields = {
  name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
  weeklyHours: z.number().min(0, "Cannot be negative").max(168, "A week has only 168 hours"),
  skillIds: z.array(idSchema).max(20, "Too many skills"),
};

const createMemberSchema = z.object({
  ...memberFields,
  skillIds: memberFields.skillIds.default([]),
});

// Every field is optional when editing: only the ones sent are changed. skillIds, if sent,
// replaces the member's skills (an empty list removes them all).
const updateMemberSchema = z
  .object(memberFields)
  .partial()
  .refine((member) => Object.values(member).some((value) => value !== undefined), {
    message: "Send at least one of name, weeklyHours or skillIds",
  });

type TeamParams = {
  teamId: string;
};

type MemberParams = TeamParams & {
  memberId: string;
};

type Skill = {
  id: number;
  name: string;
};

type MemberRow = {
  id: number;
  team_id: number;
  name: string;
  weekly_hours: string;
  skills: Skill[];
};

const MEMBER_QUERY = `
  SELECT
    m.id,
    m.team_id,
    m.name,
    m.weekly_hours,
    COALESCE(
      json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY s.name)
        FILTER (WHERE s.id IS NOT NULL),
      '[]'
    ) AS skills
  FROM members m
  LEFT JOIN member_skills ms ON ms.member_id = m.id
  LEFT JOIN skills s ON s.id = ms.skill_id
`;

function toMember(row: MemberRow) {
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    weeklyHours: Number(row.weekly_hours),
    skills: row.skills,
  };
}

membersRouter.post("/", async (req: Request<TeamParams>, res) => {
  const teamId = idSchema.safeParse(req.params.teamId);
  if (!teamId.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }

  const result = createMemberSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }

  if (!(await teamExists(teamId.data))) {
    res.status(404).json({ error: "Team not found" });
    return;
  }

  const { name, weeklyHours } = result.data;
  const skillIds = [...new Set(result.data.skillIds)];
  
  // Skills belong to a user: another user's skill counts as one that does not exist.
  if (!(await ownsSkills(userIdOf(req), skillIds))) {
    res.status(400).json({ error: "One or more skill ids do not exist" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const inserted = await client.query<{ id: number }>(
      "INSERT INTO members (team_id, name, weekly_hours) VALUES ($1, $2, $3) RETURNING id",
      [teamId.data, name, weeklyHours],
    );
    const memberId = inserted.rows[0].id;

    if (skillIds.length > 0) {
      await client.query(
        "INSERT INTO member_skills (member_id, skill_id) SELECT $1, unnest($2::int[])",
        [memberId, skillIds],
      );
    }

    const { rows } = await client.query<MemberRow>(
      MEMBER_QUERY + " WHERE m.id = $1 GROUP BY m.id",
      [memberId],
    );

    await client.query("COMMIT");
    res.status(201).json(toMember(rows[0]));
  } catch (error) {
    await client.query("ROLLBACK");
    if (isDatabaseError(error, "23503") && error.constraint === "member_skills_skill_id_fkey") {
      res.status(400).json({ error: "One or more skill ids do not exist" });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
});

membersRouter.get("/", async (req: Request<TeamParams>, res) => {
  const teamId = idSchema.safeParse(req.params.teamId);
  if (!teamId.success) {
    res.status(400).json({ error: "Team id must be a positive whole number" });
    return;
  }

  if (!(await teamExists(teamId.data))) {
    res.status(404).json({ error: "Team not found" });
    return;
  }

  const { rows } = await pool.query<MemberRow>(
    MEMBER_QUERY + " WHERE m.team_id = $1 GROUP BY m.id ORDER BY m.id",
    [teamId.data],
  );
  res.json(rows.map(toMember));
});

// Reads both ids from the URL, or answers 400 and returns null.
function parseIds(req: Request<MemberParams>, res: Response) {
  const teamId = idSchema.safeParse(req.params.teamId);
  const memberId = idSchema.safeParse(req.params.memberId);
  if (!teamId.success || !memberId.success) {
    res.status(400).json({ error: "Team and member ids must be positive whole numbers" });
    return null;
  }
  return { teamId: teamId.data, memberId: memberId.data };
}

membersRouter.patch("/:memberId", async (req: Request<MemberParams>, res) => {
  const ids = parseIds(req, res);
  if (!ids) {
    return;
  }

  const result = updateMemberSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }

  const { name, weeklyHours } = result.data;
  const skillIds = result.data.skillIds && [...new Set(result.data.skillIds)];

  if (skillIds && !(await ownsSkills(userIdOf(req), skillIds))) {
    res.status(400).json({ error: "One or more skill ids do not exist" });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // COALESCE keeps the old value for a field that was not sent (null). "AND team_id"
    // makes sure the member is in this team: a member of another team is "not found".
    const updated = await client.query(
      `UPDATE members
       SET name = COALESCE($3, name), weekly_hours = COALESCE($4, weekly_hours)
       WHERE id = $1 AND team_id = $2`,
      [ids.memberId, ids.teamId, name ?? null, weeklyHours ?? null],
    );
    if (updated.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Member not found" });
      return;
    }

    if (skillIds) {
      // Replace the whole list: simpler and safer than working out what was added or removed.
      await client.query("DELETE FROM member_skills WHERE member_id = $1", [ids.memberId]);
      if (skillIds.length > 0) {
        await client.query(
          "INSERT INTO member_skills (member_id, skill_id) SELECT $1, unnest($2::int[])",
          [ids.memberId, skillIds],
        );
      }
    }

    const { rows } = await client.query<MemberRow>(
      MEMBER_QUERY + " WHERE m.id = $1 GROUP BY m.id",
      [ids.memberId],
    );

    await client.query("COMMIT");
    res.json(toMember(rows[0]));
  } catch (error) {
    await client.query("ROLLBACK");
    if (isDatabaseError(error, "23503") && error.constraint === "member_skills_skill_id_fkey") {
      res.status(400).json({ error: "One or more skill ids do not exist" });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
});

// Also removes the member's skills, leave and planned tasks (ON DELETE CASCADE): their tasks
// go back to the backlog and are planned again with the next sprint plan.
membersRouter.delete("/:memberId", async (req: Request<MemberParams>, res) => {
  const ids = parseIds(req, res);
  if (!ids) {
    return;
  }

  const { rowCount } = await pool.query("DELETE FROM members WHERE id = $1 AND team_id = $2", [
    ids.memberId,
    ids.teamId,
  ]);
  if (rowCount === 0) {
    res.status(404).json({ error: "Member not found" });
    return;
  }
  res.status(204).end();
});
