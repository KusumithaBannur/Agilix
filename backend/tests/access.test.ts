import type TestAgent from "supertest/lib/agent.js";
import { beforeEach, describe, expect, it } from "vitest";
import { api, createSkill, createTask, createTeam, registerUser, resetDatabase } from "./helpers.js";

// Two users: the owner (api, logged in by resetDatabase) and someone else.
let other: TestAgent;

beforeEach(async () => {
  await resetDatabase();
  other = await registerUser("other@example.com");
});

describe("each user sees only their own data", () => {
  it("lists only your own teams and skills", async () => {
    // Given the owner has a team and a skill
    await createTeam("Alpha");
    await createSkill("React");

    // Then the other user sees neither
    expect((await other.get("/api/teams")).body).toEqual([]);
    expect((await other.get("/api/skills")).body).toEqual([]);
  });

  it("answers 404 for every route of another user's team, as if it did not exist", async () => {
    // Given the owner's team with a member, a task and a sprint
    const team = await createTeam("Alpha");
    const member = await api
      .post(`/api/teams/${team.id}/members`)
      .send({ name: "Priya", weeklyHours: 40 })
      .expect(201);
    const task = await createTask(team.id, "Login page");
    const sprint = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Sprint 1", startDate: "2026-12-07", endDate: "2026-12-18" })
      .expect(201);
    const base = `/api/teams/${team.id}`;

    // When the other user tries to read or change any of it, it is not found
    const attempts = [
      other.get(base),
      other.get(`${base}/members`),
      other.post(`${base}/members`).send({ name: "Mallory", weeklyHours: 40 }),
      other.patch(`${base}/members/${member.body.id}`).send({ name: "Mallory" }),
      other.delete(`${base}/members/${member.body.id}`),
      other.get(`${base}/tasks`),
      other.post(`${base}/tasks`).send({ title: "Sneaky task", priority: 1 }),
      other.patch(`${base}/tasks/${task.id}`).send({ title: "Changed" }),
      other.delete(`${base}/tasks/${task.id}`),
      other.post(`${base}/tasks/${task.id}/dependencies`).send({ dependsOnTaskId: task.id }),
      other.delete(`${base}/tasks/${task.id}/dependencies/1`),
      other.get(`${base}/sprints`),
      other.post(`${base}/sprints`).send({ name: "S", startDate: "2027-01-04", endDate: "2027-01-08" }),
      other.get(`${base}/sprints/${sprint.body.id}/plan`),
      other.post(`${base}/sprints/${sprint.body.id}/plan`),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Team not found" });
    }

    // And nothing in the owner's team was added, changed or removed
    const members = (await api.get(`${base}/members`)).body;
    expect(members.map((m: { name: string }) => m.name)).toEqual(["Priya"]);
    const tasks = (await api.get(`${base}/tasks`)).body;
    expect(tasks.map((t: { title: string }) => t.title)).toEqual(["Login page"]);
  });

  it("lets two users each have a team and a skill with the same name", async () => {
    await createTeam("Alpha");
    await createSkill("React");

    expect((await other.post("/api/teams").send({ name: "Alpha", hoursPerPoint: 2 })).status).toBe(201);
    expect((await other.post("/api/skills").send({ name: "React" })).status).toBe(201);
  });

  it("does not let you use another user's skill", async () => {
    // Given the owner's skill, and a team of the other user
    const ownersSkill = await createSkill("React");
    const team = await other.post("/api/teams").send({ name: "Beta", hoursPerPoint: 2 }).expect(201);

    // When the other user tries to give that skill to a new member, an existing member or a task
    const member = await other
      .post(`/api/teams/${team.body.id}/members`)
      .send({ name: "Mallory", weeklyHours: 40, skillIds: [ownersSkill.id] });
    const existing = await other
      .post(`/api/teams/${team.body.id}/members`)
      .send({ name: "Eve", weeklyHours: 40 })
      .expect(201);
    const edited = await other
      .patch(`/api/teams/${team.body.id}/members/${existing.body.id}`)
      .send({ skillIds: [ownersSkill.id] });
    const task = await other
      .post(`/api/teams/${team.body.id}/tasks`)
      .send({ title: "Sneaky task", priority: 1, requiredSkillId: ownersSkill.id });
    const ownTask = await other
      .post(`/api/teams/${team.body.id}/tasks`)
      .send({ title: "Own task", priority: 1 })
      .expect(201);
    const editedTask = await other
      .patch(`/api/teams/${team.body.id}/tasks/${ownTask.body.id}`)
      .send({ requiredSkillId: ownersSkill.id });

    // Then it is treated as a skill that does not exist
    expect(member.status).toBe(400);
    expect(member.body.error).toBe("One or more skill ids do not exist");
    expect(edited.status).toBe(400);
    expect(edited.body.error).toBe("One or more skill ids do not exist");
    expect(task.status).toBe(400);
    expect(task.body.error).toBe("Required skill does not exist");
    expect(editedTask.status).toBe(400);
    expect(editedTask.body.error).toBe("Required skill does not exist");
  });
});
