import { beforeEach, describe, expect, it } from "vitest";
import { pool } from "../src/db.js";
import { api, createSkill, createTask, createTeam, resetDatabase } from "./helpers.js";

beforeEach(resetDatabase);

async function createMember(teamId: number, name: string, extra: object = {}) {
  const res = await api
    .post(`/api/teams/${teamId}/members`)
    .send({ name, weeklyHours: 40, ...extra })
    .expect(201);
  return res.body as { id: number; skills: { id: number; name: string }[] };
}

describe("POST /api/teams/:teamId/members", () => {
  it("creates a member with their skills", async () => {
    // Given a team and two skills
    const team = await createTeam();
    const sql = await createSkill("SQL");
    const react = await createSkill("React");

    // When we add a member who has both skills
    const res = await api
      .post(`/api/teams/${team.id}/members`)
      .send({ name: "Priya", weeklyHours: 40, skillIds: [sql.id, react.id] });

    // Then the member comes back with the skills sorted by name
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      teamId: team.id,
      name: "Priya",
      weeklyHours: 40,
      skills: [react, sql],
      leaves: [],
    });
  });

  it("creates a member with no skills", async () => {
    const team = await createTeam();

    const res = await api
      .post(`/api/teams/${team.id}/members`)
      .send({ name: "Ravi", weeklyHours: 20 });

    expect(res.status).toBe(201);
    expect(res.body.skills).toEqual([]);
  });

  it("saves nothing if one skill id does not exist (the transaction rolls back)", async () => {
    // Given a team and one real skill
    const team = await createTeam();
    const sql = await createSkill("SQL");

    // When we add a member with the real skill and a skill id that does not exist
    const res = await api
      .post(`/api/teams/${team.id}/members`)
      .send({ name: "Priya", weeklyHours: 40, skillIds: [sql.id, 999999] });

    // Then the request fails...
    expect(res.status).toBe(400);
    // ...and the member was not half-saved
    const list = await api.get(`/api/teams/${team.id}/members`);
    expect(list.body).toEqual([]);
  });

  it("rejects more than 168 weekly hours", async () => {
    const team = await createTeam();

    const res = await api
      .post(`/api/teams/${team.id}/members`)
      .send({ name: "Priya", weeklyHours: 200 });

    expect(res.status).toBe(400);
    expect(res.body.details).toContainEqual(expect.objectContaining({ field: "weeklyHours" }));
  });

  it("returns 404 when the team does not exist", async () => {
    const res = await api
      .post("/api/teams/999999/members")
      .send({ name: "Priya", weeklyHours: 40 });

    expect(res.status).toBe(404);
  });

  it("returns 400 when the team id is not a number", async () => {
    const res = await api.post("/api/teams/abc/members").send({ name: "Priya", weeklyHours: 40 });

    expect(res.status).toBe(400);
  });
});

describe("GET /api/teams/:teamId/members", () => {
  it("lists only the members of that team", async () => {
    // Given two teams with one member each
    const alpha = await createTeam("Alpha");
    const beta = await createTeam("Beta");
    await api.post(`/api/teams/${alpha.id}/members`).send({ name: "Priya", weeklyHours: 40 });
    await api.post(`/api/teams/${beta.id}/members`).send({ name: "Ravi", weeklyHours: 20 });

    // When we list Alpha's members
    const res = await api.get(`/api/teams/${alpha.id}/members`);

    // Then only Priya is there
    expect(res.status).toBe(200);
    expect(res.body.map((member: { name: string }) => member.name)).toEqual(["Priya"]);
  });
});

describe("PATCH /api/teams/:teamId/members/:memberId", () => {
  it("changes only the fields that are sent", async () => {
    // Given Priya, who knows SQL
    const team = await createTeam();
    const sql = await createSkill("SQL");
    const priya = await createMember(team.id, "Priya", { skillIds: [sql.id] });

    // When only her weekly hours change
    const res = await api
      .patch(`/api/teams/${team.id}/members/${priya.id}`)
      .send({ weeklyHours: 20 });

    // Then her name and skills stay the same
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: priya.id,
      teamId: team.id,
      name: "Priya",
      weeklyHours: 20,
      skills: [sql],
      leaves: [],
    });
  });

  it("replaces the skills with the list that is sent", async () => {
    // Given Priya, who knows SQL
    const team = await createTeam();
    const sql = await createSkill("SQL");
    const react = await createSkill("React");
    const priya = await createMember(team.id, "Priya", { skillIds: [sql.id] });

    // When her skills are set to React only, and then to none
    const swapped = await api
      .patch(`/api/teams/${team.id}/members/${priya.id}`)
      .send({ skillIds: [react.id] });
    const cleared = await api
      .patch(`/api/teams/${team.id}/members/${priya.id}`)
      .send({ skillIds: [] });

    // Then SQL is gone after the first, and everything after the second
    expect(swapped.body.skills).toEqual([react]);
    expect(cleared.body.skills).toEqual([]);
  });

  it("changes nothing if one skill id does not exist", async () => {
    const team = await createTeam();
    const sql = await createSkill("SQL");
    const priya = await createMember(team.id, "Priya", { skillIds: [sql.id] });

    const res = await api
      .patch(`/api/teams/${team.id}/members/${priya.id}`)
      .send({ name: "Priya S", skillIds: [999999] });

    expect(res.status).toBe(400);
    const [saved] = (await api.get(`/api/teams/${team.id}/members`)).body;
    expect(saved.name).toBe("Priya");
    expect(saved.skills).toEqual([sql]);
  });

  it("rejects an empty change and invalid values", async () => {
    const team = await createTeam();
    const priya = await createMember(team.id, "Priya");
    const url = `/api/teams/${team.id}/members/${priya.id}`;

    const empty = await api.patch(url).send({});
    const tooMany = await api.patch(url).send({ weeklyHours: 200 });
    const blank = await api.patch(url).send({ name: "  " });

    expect(empty.status).toBe(400);
    expect(tooMany.body.details).toContainEqual(expect.objectContaining({ field: "weeklyHours" }));
    expect(blank.body.details).toContainEqual(expect.objectContaining({ field: "name" }));
  });

  it("returns 404 for a member of another team, and changes nothing", async () => {
    // Given Ravi in team Beta
    const alpha = await createTeam("Alpha");
    const beta = await createTeam("Beta");
    const ravi = await createMember(beta.id, "Ravi");

    // When he is edited through team Alpha's URL
    const res = await api
      .patch(`/api/teams/${alpha.id}/members/${ravi.id}`)
      .send({ name: "Changed" });

    // Then he is not found, and is still called Ravi
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Member not found" });
    const [saved] = (await api.get(`/api/teams/${beta.id}/members`)).body;
    expect(saved.name).toBe("Ravi");
  });

  it("returns 400 when the member id is not a number", async () => {
    const team = await createTeam();

    const res = await api.patch(`/api/teams/${team.id}/members/abc`).send({ name: "Priya" });

    expect(res.status).toBe(400);
  });
});

describe("DELETE /api/teams/:teamId/members/:memberId", () => {
  it("removes the member, and their planned tasks go back to the backlog", async () => {
    // Given Priya with a task planned for her in a sprint
    const team = await createTeam();
    const priya = await createMember(team.id, "Priya");
    const task = await createTask(team.id, "Build API", { storyPoints: 3 });
    const sprint = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Sprint 1", startDate: "2026-12-07", endDate: "2026-12-18" })
      .expect(201);
    await pool.query("INSERT INTO assignments (task_id, member_id, sprint_id) VALUES ($1, $2, $3)", [
      task.id,
      priya.id,
      sprint.body.id,
    ]);

    // When she is removed
    const res = await api.delete(`/api/teams/${team.id}/members/${priya.id}`);

    // Then she is gone, her assignment is gone, and the task itself is still there
    expect(res.status).toBe(204);
    expect((await api.get(`/api/teams/${team.id}/members`)).body).toEqual([]);
    const plan = await api.get(`/api/teams/${team.id}/sprints/${sprint.body.id}/plan`);
    expect(plan.body.assignments).toEqual([]);
    expect((await api.get(`/api/teams/${team.id}/tasks`)).body).toHaveLength(1);
  });

  it("returns 404 for a member of another team, and removes nothing", async () => {
    const alpha = await createTeam("Alpha");
    const beta = await createTeam("Beta");
    const ravi = await createMember(beta.id, "Ravi");

    const res = await api.delete(`/api/teams/${alpha.id}/members/${ravi.id}`);

    expect(res.status).toBe(404);
    expect((await api.get(`/api/teams/${beta.id}/members`)).body).toHaveLength(1);
  });

  it("returns 404 when the member was already removed", async () => {
    const team = await createTeam();
    const priya = await createMember(team.id, "Priya");
    await api.delete(`/api/teams/${team.id}/members/${priya.id}`).expect(204);

    const again = await api.delete(`/api/teams/${team.id}/members/${priya.id}`);

    expect(again.status).toBe(404);
  });
});
