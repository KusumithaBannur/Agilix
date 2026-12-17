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

type Leave = {
  id: number;
  startDate: string;
  endDate: string;
};

type MemberRow = {
  id: number;
  team_id: number;
  name: string;
  weekly_hours: string;
  skills: Skill[];
  leaves: Leave[];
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
    ) AS skills,
    -- A subquery, not another JOIN: joining both skills and leaves would repeat every
    -- skill once per leave.
    COALESCE(
      (SELECT json_agg(
                json_build_object(
                  'id', l.id,
                  'startDate', to_char(l.start_date, 'YYYY-MM-DD'),
                  'endDate', to_char(l.end_date, 'YYYY-MM-DD')
                )
                ORDER BY l.start_date, l.id
              )
       FROM member_leaves l
       WHERE l.member_id = m.id),
      '[]'
    ) AS leaves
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
    leaves: row.leaves,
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

// Leave can be up to a year long: longer is almost certainly a typing mistake in the year.
const MAX_LEAVE_DAYS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;

const leaveSchema = z
  .object({
    startDate: z.iso.date("Use the format YYYY-MM-DD"),
    endDate: z.iso.date("Use the format YYYY-MM-DD"),
  })
  // Dates in YYYY-MM-DD form sort correctly as text, so a string comparison is enough.
  .refine((leave) => leave.endDate >= leave.startDate, {
    message: "End date cannot be before the start date",
    path: ["endDate"],
  })
  .refine(
    (leave) =>
      (Date.parse(leave.endDate) - Date.parse(leave.startDate)) / DAY_MS + 1 <= MAX_LEAVE_DAYS,
    { message: `Leave can be at most ${MAX_LEAVE_DAYS} days`, path: ["endDate"] },
  );

type LeaveParams = MemberParams & {
  leaveId: string;
};

membersRouter.post("/:memberId/leaves", async (req: Request<MemberParams>, res) => {
  const ids = parseIds(req, res);
  if (!ids) {
    return;
  }

  const result = leaveSchema.safeParse(req.body);
  if (!result.success) {
    sendValidationError(res, result.error);
    return;
  }
  const { startDate, endDate } = result.data;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock the member, so two requests adding leave for them run one after the other and
    // the overlap check below cannot miss a leave that is being added at the same time.
    const member = await client.query<{ name: string }>(
      "SELECT name FROM members WHERE id = $1 AND team_id = $2 FOR UPDATE",
      [ids.memberId, ids.teamId],
    );
    if (member.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Member not found" });
      return;
    }

    // Two date ranges overlap when each one starts before the other one ends.
    const overlapping = await client.query<Leave>(
      `SELECT
         id,
         to_char(start_date, 'YYYY-MM-DD') AS "startDate",
         to_char(end_date, 'YYYY-MM-DD') AS "endDate"
       FROM member_leaves
       WHERE member_id = $1 AND start_date <= $3 AND end_date >= $2
       ORDER BY start_date
       LIMIT 1`,
      [ids.memberId, startDate, endDate],
    );
    if (overlapping.rows.length > 0) {
      await client.query("ROLLBACK");
      res.status(409).json({
        error: `${member.rows[0].name} is already on leave on some of these days`,
        overlapsWith: overlapping.rows[0],
      });
      return;
    }

    const { rows } = await client.query<Leave>(
      `INSERT INTO member_leaves (member_id, start_date, end_date)
       VALUES ($1, $2, $3)
       RETURNING
         id,
         to_char(start_date, 'YYYY-MM-DD') AS "startDate",
         to_char(end_date, 'YYYY-MM-DD') AS "endDate"`,
      [ids.memberId, startDate, endDate],
    );

    await client.query("COMMIT");
    res.status(201).json({ ...rows[0], memberId: ids.memberId });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

membersRouter.delete("/:memberId/leaves/:leaveId", async (req: Request<LeaveParams>, res) => {
  const ids = parseIds(req, res);
  if (!ids) {
    return;
  }
  const leaveId = idSchema.safeParse(req.params.leaveId);
  if (!leaveId.success) {
    res.status(400).json({ error: "Leave id must be a positive whole number" });
    return;
  }

  // The join makes sure the leave belongs to this member, and the member to this team.
  const { rowCount } = await pool.query(
    `DELETE FROM member_leaves l
     USING members m
     WHERE l.id = $1 AND l.member_id = $2 AND m.id = l.member_id AND m.team_id = $3`,
    [leaveId.data, ids.memberId, ids.teamId],
  );
  if (rowCount === 0) {
    res.status(404).json({ error: "Leave not found" });
    return;
  }
  res.status(204).end();
});
