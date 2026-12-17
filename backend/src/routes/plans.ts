import { type Request, Router } from "express";
import { availableHours, type Leave, leaveDays } from "../capacity.js";
import { isDatabaseError, pool } from "../db.js";
import {
  callOptimizer,
  OptimizerFailedError,
  type OptimizerResponse,
  OptimizerUnavailableError,
} from "../optimizer.js";
import { logger } from "../logger.js";
import { idSchema } from "../validation.js";

export const plansRouter = Router({ mergeParams: true });

type PlanParams = {
  teamId: string;
  sprintId: string;
};

type SprintRow = {
  id: number;
  start_date: string;
  end_date: string;
  hours_per_point: string;
};

type MemberRow = {
  id: number;
  name: string;
  weekly_hours: string;
  skill_ids: number[];
  leaves: Leave[];
};

type TaskRow = {
  id: number;
  title: string;
  priority: number;
  deadline: string | null;
  story_points: number | null;
  required_skill_id: number | null;
  depends_on: number[];
};

// One saved assignment, with what is needed to show it.
type Assigned = {
  taskId: number;
  taskTitle: string;
  storyPoints: number;
  memberId: number;
};

function parseIds(req: Request<PlanParams>) {
  const teamId = idSchema.safeParse(req.params.teamId);
  const sprintId = idSchema.safeParse(req.params.sprintId);
  if (!teamId.success || !sprintId.success) {
    return null;
  }
  return { teamId: teamId.data, sprintId: sprintId.data };
}

// The sprint, only if it belongs to this team, with the team's hours per story point.
async function loadSprint(teamId: number, sprintId: number) {
  const { rows } = await pool.query<SprintRow>(
    `SELECT
       s.id,
       to_char(s.start_date, 'YYYY-MM-DD') AS start_date,
       to_char(s.end_date, 'YYYY-MM-DD') AS end_date,
       t.hours_per_point
     FROM sprints s
     JOIN teams t ON t.id = s.team_id
     WHERE s.id = $1 AND s.team_id = $2`,
    [sprintId, teamId],
  );
  return rows[0];
}

// Each member with their skills, and their leave that falls at least partly in the sprint.
async function loadMembers(teamId: number, sprint: SprintRow) {
  const { rows } = await pool.query<MemberRow>(
    `SELECT
       m.id,
       m.name,
       m.weekly_hours,
       COALESCE(
         array_agg(ms.skill_id ORDER BY ms.skill_id) FILTER (WHERE ms.skill_id IS NOT NULL),
         '{}'
       ) AS skill_ids,
       COALESCE(
         (SELECT json_agg(
                   json_build_object(
                     'startDate', to_char(l.start_date, 'YYYY-MM-DD'),
                     'endDate', to_char(l.end_date, 'YYYY-MM-DD')
                   )
                 )
          FROM member_leaves l
          WHERE l.member_id = m.id AND l.start_date <= $3 AND l.end_date >= $2),
         '[]'
       ) AS leaves
     FROM members m
     LEFT JOIN member_skills ms ON ms.member_id = m.id
     WHERE m.team_id = $1
     GROUP BY m.id
     ORDER BY m.id`,
    [teamId, sprint.start_date, sprint.end_date],
  );
  return rows;
}

// Hours the member can work in this sprint, after taking off their leave.
function memberHours(member: MemberRow, sprint: SprintRow) {
  return availableHours(
    Number(member.weekly_hours),
    sprint.start_date,
    sprint.end_date,
    member.leaves,
  );
}

// The backlog for this sprint: every task of the team that is not planned in another sprint.
// Tasks already planned in this sprint are included, so planning again can change them.
async function loadTasks(teamId: number, sprintId: number) {
  const { rows } = await pool.query<TaskRow>(
    `SELECT
       t.id,
       t.title,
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
     WHERE t.team_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM assignments a WHERE a.task_id = t.id AND a.sprint_id <> $2
       )
     ORDER BY t.id`,
    [teamId, sprintId],
  );
  return rows;
}

// Tasks planned in sprints that end before this one starts. They will be done by then,
// so tasks that depend on them can go into this sprint.
async function loadTasksPlannedEarlier(teamId: number, startDate: string) {
  const { rows } = await pool.query<{ task_id: number }>(
    `SELECT a.task_id
     FROM assignments a
     JOIN sprints s ON s.id = a.sprint_id
     WHERE s.team_id = $1 AND s.end_date < $2
     ORDER BY a.task_id`,
    [teamId, startDate],
  );
  return rows.map((row) => row.task_id);
}

function roundHours(hours: number) {
  return Math.round(hours * 100) / 100;
}

// Turns saved assignments into what the API returns: names, hours, and each member's load.
// Used by both POST and GET, so a plan looks the same right after planning and later.
function describePlan(sprint: SprintRow, members: MemberRow[], assigned: Assigned[]) {
  const hoursPerPoint = Number(sprint.hours_per_point);
  const memberNames = new Map(members.map((m) => [m.id, m.name]));
  const plannedHours = new Map<number, number>();

  const assignments = assigned.map((a) => {
    const hours = roundHours(a.storyPoints * hoursPerPoint);
    plannedHours.set(a.memberId, (plannedHours.get(a.memberId) ?? 0) + hours);
    return {
      taskId: a.taskId,
      taskTitle: a.taskTitle,
      memberId: a.memberId,
      memberName: memberNames.get(a.memberId) ?? null,
      hours,
    };
  });

  const memberLoad = members.map((m) => ({
    memberId: m.id,
    memberName: m.name,
    plannedHours: roundHours(plannedHours.get(m.id) ?? 0),
    availableHours: memberHours(m, sprint),
    leaveDays: leaveDays(sprint.start_date, sprint.end_date, m.leaves),
  }));

  return { assignments, memberLoad };
}

// The optimizer is another program: only accept tasks and members that we actually sent.
function checkPlan(plan: OptimizerResponse, tasks: Map<number, TaskRow>, memberIds: Set<number>) {
  const planned = new Set<number>();
  for (const a of plan.assignments) {
    const task = tasks.get(a.taskId);
    if (!task || task.story_points === null || !memberIds.has(a.memberId) || planned.has(a.taskId)) {
      return false;
    }
    planned.add(a.taskId);
  }
  return plan.unplanned.every((u) => tasks.has(u.taskId) && !planned.has(u.taskId));
}

plansRouter.post("/", async (req: Request<PlanParams>, res) => {
  const ids = parseIds(req);
  if (!ids) {
    res.status(400).json({ error: "Team id and sprint id must be positive whole numbers" });
    return;
  }

  const sprint = await loadSprint(ids.teamId, ids.sprintId);
  if (!sprint) {
    res.status(404).json({ error: "Sprint not found in this team" });
    return;
  }

  const members = await loadMembers(ids.teamId, sprint);
  if (members.length === 0) {
    res.status(400).json({ error: "Add members to the team before planning a sprint" });
    return;
  }
  const tasks = await loadTasks(ids.teamId, ids.sprintId);
  const plannedEarlier = await loadTasksPlannedEarlier(ids.teamId, sprint.start_date);

  // Step 1: ask the optimizer. No transaction is open while we wait for it,
  // so a slow solve does not hold a database connection or any locks.
  let plan: OptimizerResponse;
  try {
    plan = await callOptimizer({
      hoursPerPoint: Number(sprint.hours_per_point),
      sprint: { startDate: sprint.start_date, endDate: sprint.end_date },
      members: members.map((m) => ({
        id: m.id,
        availableHours: memberHours(m, sprint),
        skillIds: m.skill_ids,
      })),
      tasks: tasks.map((t) => ({
        id: t.id,
        priority: t.priority,
        storyPoints: t.story_points,
        deadline: t.deadline,
        requiredSkillId: t.required_skill_id,
        dependsOn: t.depends_on,
      })),
      alreadyPlannedTaskIds: plannedEarlier,
    });
  } catch (error) {
    if (error instanceof OptimizerUnavailableError) {
      logger.error("Optimizer problem", { error: error.message });
      res.status(503).json({ error: "The optimizer is not reachable. Start it and try again." });
      return;
    }
    if (error instanceof OptimizerFailedError) {
      logger.error("Optimizer problem", { error: error.message });
      res.status(502).json({ error: "The optimizer could not plan this sprint" });
      return;
    }
    throw error;
  }

  const tasksById = new Map(tasks.map((t) => [t.id, t]));
  if (!checkPlan(plan, tasksById, new Set(members.map((m) => m.id)))) {
    logger.error("The optimizer returned tasks or members that were not sent to it");
    res.status(502).json({ error: "The optimizer could not plan this sprint" });
    return;
  }

  // Step 2: save the plan, replacing any earlier plan of this sprint, all or nothing.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock the sprint so two plans of the same sprint are saved one after the other.
    const locked = await client.query("SELECT id FROM sprints WHERE id = $1 FOR UPDATE", [
      ids.sprintId,
    ]);
    if (locked.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Sprint not found in this team" });
      return;
    }

    await client.query("DELETE FROM assignments WHERE sprint_id = $1", [ids.sprintId]);
    if (plan.assignments.length > 0) {
      await client.query(
        `INSERT INTO assignments (task_id, member_id, sprint_id)
         SELECT task_id, member_id, $3
         FROM unnest($1::int[], $2::int[]) AS planned(task_id, member_id)`,
        [plan.assignments.map((a) => a.taskId), plan.assignments.map((a) => a.memberId), ids.sprintId],
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    // 23505: a task was planned in another sprint meanwhile (task_id is the primary key).
    // 23503: a task or member was deleted meanwhile.
    if (isDatabaseError(error, "23505") || isDatabaseError(error, "23503")) {
      res.status(409).json({
        error: "The backlog or the team changed while planning. Plan the sprint again.",
      });
      return;
    }
    throw error;
  } finally {
    client.release();
  }

  const assigned = plan.assignments.map((a) => {
    const task = tasksById.get(a.taskId)!;
    return {
      taskId: a.taskId,
      taskTitle: task.title,
      storyPoints: task.story_points!,
      memberId: a.memberId,
    };
  });

  res.json({
    sprintId: ids.sprintId,
    status: plan.status,
    ...describePlan(sprint, members, assigned),
    unplanned: plan.unplanned.map((u) => ({
      taskId: u.taskId,
      taskTitle: tasksById.get(u.taskId)!.title,
      reason: u.reason,
      message: u.message,
    })),
  });
});

plansRouter.get("/", async (req: Request<PlanParams>, res) => {
  const ids = parseIds(req);
  if (!ids) {
    res.status(400).json({ error: "Team id and sprint id must be positive whole numbers" });
    return;
  }

  const sprint = await loadSprint(ids.teamId, ids.sprintId);
  if (!sprint) {
    res.status(404).json({ error: "Sprint not found in this team" });
    return;
  }

  const members = await loadMembers(ids.teamId, sprint);
  const { rows } = await pool.query<{
    task_id: number;
    title: string;
    story_points: number;
    member_id: number;
  }>(
    `SELECT a.task_id, t.title, t.story_points, a.member_id
     FROM assignments a
     JOIN tasks t ON t.id = a.task_id
     WHERE a.sprint_id = $1
     ORDER BY a.task_id`,
    [ids.sprintId],
  );

  const assigned = rows.map((row) => ({
    taskId: row.task_id,
    taskTitle: row.title,
    storyPoints: row.story_points,
    memberId: row.member_id,
  }));

  res.json({ sprintId: ids.sprintId, ...describePlan(sprint, members, assigned) });
});