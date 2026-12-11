import request from "supertest";
import { app } from "../src/app.js";
import { pool } from "../src/db.js";

// An agent keeps cookies between requests, like a browser. Each test starts by registering
// with it (see resetDatabase), so every request it sends is from a logged-in user.
export const api = request.agent(app);

export const TEST_PASSWORD = "correct-horse-battery";

/** Registers a new user with a fresh agent, and returns that agent (logged in as them). */
export async function registerUser(email: string, agent = request.agent(app)) {
  await agent.post("/api/auth/register").send({ email, password: TEST_PASSWORD }).expect(201);
  return agent;
}

export async function resetDatabase() {
  // Deleting the users also deletes their teams and skills (ON DELETE CASCADE).
  await pool.query("DELETE FROM users");
  await registerUser("owner@example.com", api);
}

export async function createTeam(name = "Alpha", hoursPerPoint = 2) {
  const res = await api.post("/api/teams").send({ name, hoursPerPoint }).expect(201);
  return res.body as { id: number; name: string; hoursPerPoint: number };
}

export async function createSkill(name: string) {
  const res = await api.post("/api/skills").send({ name }).expect(201);
  return res.body as { id: number; name: string };
}

export async function createTask(teamId: number, title: string, extra: object = {}) {
  const res = await api
    .post(`/api/teams/${teamId}/tasks`)
    .send({ title, priority: 2, ...extra })
    .expect(201);
  return res.body as { id: number; dependsOn: number[] };
}

