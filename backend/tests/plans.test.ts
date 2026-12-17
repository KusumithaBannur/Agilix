import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pool } from "../src/db.js";
import { plan, startFakeOptimizer, unusedUrl } from "./fakeOptimizer.js";
import { api, createSkill, createTask, createTeam, resetDatabase } from "./helpers.js";

let optimizer: Awaited<ReturnType<typeof startFakeOptimizer>>;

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
});

async function createMember(teamId: number, name: string, weeklyHours: number, skillIds: number[] = []) {
  const res = await api
    .post(`/api/teams/${teamId}/members`)
    .send({ name, weeklyHours, skillIds })
    .expect(201);
  return res.body as { id: number; name: string };
}

async function createSprint(teamId: number, name: string, startDate: string, endDate: string) {
  const res = await api
    .post(`/api/teams/${teamId}/sprints`)
    .send({ name, startDate, endDate })
    .expect(201);
  return res.body as { id: number };
}

function planUrl(teamId: number, sprintId: number) {
  return `/api/teams/${teamId}/sprints/${sprintId}/plan`;
}

// A team with two members, two tasks and a two-week sprint (Monday 7 to Friday 18 December).
async function createTeamWithBacklog() {
  const team = await createTeam("Alpha", 2);
  const backend = await createSkill("Backend");
  const asha = await createMember(team.id, "Asha", 40, [backend.id]);
  const ben = await createMember(team.id, "Ben", 20);
  const login = await createTask(team.id, "Login page", {
    priority: 1,
    storyPoints: 5,
    deadline: "2026-12-10",
    requiredSkillId: backend.id,
  });
  const logout = await createTask(team.id, "Logout button", { dependsOn: [login.id] });
  const sprint = await createSprint(team.id, "Sprint 1", "2026-12-07", "2026-12-18");
  return { team, backend, asha, ben, login, logout, sprint };
}

describe("POST /api/teams/:teamId/sprints/:sprintId/plan", () => {
  it("sends the backlog and each member's hours for the sprint to the optimizer", async () => {
    // Given a team with a backlog and a sprint of 10 working days
    const { team, backend, asha, ben, login, logout, sprint } = await createTeamWithBacklog();
    optimizer.answerWith(() => plan([]));

    // When we plan the sprint
    await api.post(planUrl(team.id, sprint.id)).expect(200);

    // Then the optimizer gets the hours for working days only (40 h a week -> 80 h in 10 days)
    expect(optimizer.requests).toEqual([
      {
        hoursPerPoint: 2,
        sprint: { startDate: "2026-12-07", endDate: "2026-12-18" },
        members: [
          { id: asha.id, availableHours: 80, skillIds: [backend.id] },
          { id: ben.id, availableHours: 40, skillIds: [] },
        ],
        tasks: [
          {
            id: login.id,
            priority: 1,
            storyPoints: 5,
            deadline: "2026-12-10",
            requiredSkillId: backend.id,
            dependsOn: [],
          },
          {
            id: logout.id,
            priority: 2,
            storyPoints: null,
            deadline: null,
            requiredSkillId: null,
            dependsOn: [login.id],
          },
        ],
        alreadyPlannedTaskIds: [],
      },
    ]);
  });

  it("saves the plan and returns it with names, hours and the reasons for left-out tasks", async () => {
    const { team, asha, ben, login, logout, sprint } = await createTeamWithBacklog();
    const reason = { taskId: logout.id, reason: "no_story_points", message: "Estimate it first." };
    optimizer.answerWith(() => plan([{ taskId: login.id, memberId: asha.id }], [reason]));

    const res = await api.post(planUrl(team.id, sprint.id));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sprintId: sprint.id,
      status: "optimal",
      assignments: [
        { taskId: login.id, taskTitle: "Login page", memberId: asha.id, memberName: "Asha", hours: 10 },
      ],
      memberLoad: [
        { memberId: asha.id, memberName: "Asha", plannedHours: 10, availableHours: 80, leaveDays: 0 },
        { memberId: ben.id, memberName: "Ben", plannedHours: 0, availableHours: 40, leaveDays: 0 },
      ],
      unplanned: [{ ...reason, taskTitle: "Logout button" }],
    });

    // And the saved plan can be read back later
    const saved = await api.get(planUrl(team.id, sprint.id)).expect(200);
    expect(saved.body.assignments).toEqual(res.body.assignments);
    expect(saved.body.memberLoad).toEqual(res.body.memberLoad);
  });

  it("replaces the earlier plan when the sprint is planned again", async () => {
    const { team, asha, ben, login, logout, sprint } = await createTeamWithBacklog();
    const other = await createTask(team.id, "Settings page", { storyPoints: 3 });

    optimizer.answerWith(() =>
      plan([
        { taskId: login.id, memberId: asha.id },
        { taskId: other.id, memberId: asha.id },
      ]),
    );
    await api.post(planUrl(team.id, sprint.id)).expect(200);

    // When it is planned again and the optimizer now chooses differently
    optimizer.answerWith(() => plan([{ taskId: other.id, memberId: ben.id }]));
    await api.post(planUrl(team.id, sprint.id)).expect(200);

    // Then only the new plan is saved
    const saved = await api.get(planUrl(team.id, sprint.id)).expect(200);
    expect(saved.body.assignments).toEqual([
      expect.objectContaining({ taskId: other.id, memberId: ben.id }),
    ]);
    // And the tasks from the first plan were sent again, so they could be moved
    expect(optimizer.requests[1].tasks.map((t: { id: number }) => t.id)).toEqual([
      login.id,
      logout.id,
      other.id,
    ]);
  });

  it("counts tasks planned in an earlier sprint as done, and leaves out tasks planned in any other sprint", async () => {
    const team = await createTeam();
    const member = await createMember(team.id, "Asha", 40);
    const first = await createTask(team.id, "First", { storyPoints: 1 });
    const second = await createTask(team.id, "Second", { storyPoints: 1, dependsOn: [first.id] });
    const third = await createTask(team.id, "Third", { storyPoints: 1 });
    const sprint1 = await createSprint(team.id, "Sprint 1", "2026-12-07", "2026-12-18");
    const sprint2 = await createSprint(team.id, "Sprint 2", "2026-12-21", "2027-01-01");
    const sprint3 = await createSprint(team.id, "Sprint 3", "2027-01-04", "2027-01-15");

    // Given "First" is planned in sprint 1 and "Third" in sprint 3
    optimizer.answerWith(() => plan([{ taskId: first.id, memberId: member.id }]));
    await api.post(planUrl(team.id, sprint1.id)).expect(200);
    optimizer.answerWith(() => plan([{ taskId: third.id, memberId: member.id }]));
    await api.post(planUrl(team.id, sprint3.id)).expect(200);

    // When we plan sprint 2
    optimizer.answerWith(() => plan([]));
    await api.post(planUrl(team.id, sprint2.id)).expect(200);

    // Then only "Second" is sent, and "First" (sprint 1, earlier) counts as done,
    // but "Third" (sprint 3, later) does not
    const request = optimizer.requests[2];
    expect(request.tasks.map((t: { id: number }) => t.id)).toEqual([second.id]);
    expect(request.alreadyPlannedTaskIds).toEqual([first.id]);
  });

  it("returns 503 and keeps the saved plan when the optimizer is not running", async () => {
    const { team, asha, login, sprint } = await createTeamWithBacklog();
    optimizer.answerWith(() => plan([{ taskId: login.id, memberId: asha.id }]));
    await api.post(planUrl(team.id, sprint.id)).expect(200);

    // When the optimizer cannot be reached
    process.env.OPTIMIZER_URL = await unusedUrl();
    const res = await api.post(planUrl(team.id, sprint.id));

    // Then the request fails clearly and the earlier plan is untouched
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/not reachable/);
    const saved = await api.get(planUrl(team.id, sprint.id)).expect(200);
    expect(saved.body.assignments).toHaveLength(1);
  });

  it("returns 502 when the optimizer answers with an error", async () => {
    const { team, sprint } = await createTeamWithBacklog();
    optimizer.answerWith(() => ({ status: 500, body: { detail: "boom" } }));

    const res = await api.post(planUrl(team.id, sprint.id));

    expect(res.status).toBe(502);
  });

  it("returns 502 and saves nothing when the optimizer plans a task it was not sent", async () => {
    const { team, asha, login, sprint } = await createTeamWithBacklog();
    optimizer.answerWith(() =>
      plan([
        { taskId: login.id, memberId: asha.id },
        { taskId: 999999, memberId: asha.id },
      ]),
    );

    const res = await api.post(planUrl(team.id, sprint.id));

    expect(res.status).toBe(502);
    const saved = await api.get(planUrl(team.id, sprint.id)).expect(200);
    expect(saved.body.assignments).toEqual([]);
  });

  it("returns 409 when another sprint takes a task while this one is being planned", async () => {
    const { team, asha, login, sprint } = await createTeamWithBacklog();
    const sprint2 = await createSprint(team.id, "Sprint 2", "2026-12-21", "2027-01-01");

    // Given that while the optimizer is working, "Login page" is saved in sprint 2
    optimizer.answerWith(async () => {
      await pool.query("INSERT INTO assignments (task_id, member_id, sprint_id) VALUES ($1, $2, $3)", [
        login.id,
        asha.id,
        sprint2.id,
      ]);
      return plan([{ taskId: login.id, memberId: asha.id }]);
    });

    // When the optimizer answers with "Login page" for sprint 1
    const res = await api.post(planUrl(team.id, sprint.id));

    // Then the task is not planned twice
    expect(res.status).toBe(409);
    const saved = await api.get(planUrl(team.id, sprint.id)).expect(200);
    expect(saved.body.assignments).toEqual([]);
  });

  it("refuses to plan for a team without members, without calling the optimizer", async () => {
    const team = await createTeam();
    await createTask(team.id, "Lonely task", { storyPoints: 3 });
    const sprint = await createSprint(team.id, "Sprint 1", "2026-12-07", "2026-12-18");

    const res = await api.post(planUrl(team.id, sprint.id));

    expect(res.status).toBe(400);
    expect(optimizer.requests).toHaveLength(0);
  });

  it("returns 404 for a sprint of another team", async () => {
    const { sprint } = await createTeamWithBacklog();
    const otherTeam = await createTeam("Beta");

    const res = await api.post(planUrl(otherTeam.id, sprint.id));

    expect(res.status).toBe(404);
  });

  it("returns 400 for ids that are not numbers", async () => {
    const res = await api.post("/api/teams/abc/sprints/1/plan");

    expect(res.status).toBe(400);
  });
});

describe("member leave in sprint planning", () => {
  async function addLeave(teamId: number, memberId: number, startDate: string, endDate: string) {
    await api
      .post(`/api/teams/${teamId}/members/${memberId}/leaves`)
      .send({ startDate, endDate })
      .expect(201);
  }

  it("sends the optimizer fewer hours for a member on leave during the sprint", async () => {
    // Given Asha (40 h a week) on leave Monday 14 to Wednesday 16 December, and Ben (20 h a
    // week) on leave only after the sprint
    const { team, asha, ben, sprint } = await createTeamWithBacklog();
    await addLeave(team.id, asha.id, "2026-12-14", "2026-12-16");
    await addLeave(team.id, ben.id, "2026-12-21", "2026-12-24");
    optimizer.answerWith(() => plan([]));

    // When we plan the sprint
    const res = await api.post(planUrl(team.id, sprint.id)).expect(200);

    // Then Asha has 7 working days of 8 hours, and Ben keeps all his hours
    expect(optimizer.requests[0].members).toEqual([
      expect.objectContaining({ id: asha.id, availableHours: 56 }),
      expect.objectContaining({ id: ben.id, availableHours: 40 }),
    ]);
    expect(res.body.memberLoad).toEqual([
      { memberId: asha.id, memberName: "Asha", plannedHours: 0, availableHours: 56, leaveDays: 3 },
      { memberId: ben.id, memberName: "Ben", plannedHours: 0, availableHours: 40, leaveDays: 0 },
    ]);

    // And the saved plan shows the same
    const saved = await api.get(planUrl(team.id, sprint.id)).expect(200);
    expect(saved.body.memberLoad).toEqual(res.body.memberLoad);
  });

  it("gives 0 hours to a member on leave for the whole sprint", async () => {
    const { team, asha, sprint } = await createTeamWithBacklog();
    await addLeave(team.id, asha.id, "2026-12-01", "2026-12-31");
    optimizer.answerWith(() => plan([]));

    const res = await api.post(planUrl(team.id, sprint.id)).expect(200);

    expect(optimizer.requests[0].members[0]).toEqual(
      expect.objectContaining({ id: asha.id, availableHours: 0 }),
    );
    expect(res.body.memberLoad[0]).toEqual(
      expect.objectContaining({ availableHours: 0, leaveDays: 10 }),
    );
  });
});

describe("GET /api/teams/:teamId/sprints/:sprintId/plan", () => {
  it("returns an empty plan with everyone's hours for a sprint not planned yet", async () => {
    const { team, asha, ben, sprint } = await createTeamWithBacklog();

    const res = await api.get(planUrl(team.id, sprint.id));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sprintId: sprint.id,
      assignments: [],
      memberLoad: [
        { memberId: asha.id, memberName: "Asha", plannedHours: 0, availableHours: 80, leaveDays: 0 },
        { memberId: ben.id, memberName: "Ben", plannedHours: 0, availableHours: 40, leaveDays: 0 },
      ],
    });
  });

  it("returns 404 for a sprint that does not exist", async () => {
    const team = await createTeam();

    const res = await api.get(planUrl(team.id, 999999));

    expect(res.status).toBe(404);
  });
});