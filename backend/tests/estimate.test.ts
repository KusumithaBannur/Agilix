import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startFakeOptimizer, unusedUrl } from "./fakeOptimizer.js";
import { api, createTask, createTeam, registerUser, resetDatabase } from "./helpers.js";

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

function estimateUrl(teamId: number) {
  return `/api/teams/${teamId}/tasks/estimate`;
}

describe("POST /api/teams/:teamId/tasks/estimate", () => {
  it("sends the text and this team's story points to the model, and returns its suggestion", async () => {
    const team = await createTeam("Alpha");
    const other = await createTeam("Beta");
    await createTask(team.id, "Login page", { storyPoints: 5 });
    await createTask(team.id, "Logout button", { storyPoints: 2 });
    await createTask(team.id, "Not estimated yet");
    await createTask(other.id, "Another team's task", { storyPoints: 40 });
    optimizer.answerWith(() => ({ status: 200, body: { storyPoints: 3, basis: "team" } }));

    const res = await api
      .post(estimateUrl(team.id))
      .send({ title: "  Reset password  ", description: "Email a reset link" })
      .expect(200);

    expect(res.body).toEqual({ storyPoints: 3, basis: "team" });
    expect(optimizer.paths).toEqual(["/estimate"]);
    const sent = optimizer.requests[0];
    expect(sent.title).toBe("Reset password");
    expect(sent.description).toBe("Email a reset link");
    expect([...sent.teamStoryPoints].sort()).toEqual([2, 5]);
  });

  it("works without a description", async () => {
    const team = await createTeam();
    optimizer.answerWith(() => ({ status: 200, body: { storyPoints: 5, basis: "default" } }));

    await api.post(estimateUrl(team.id)).send({ title: "Reset password" }).expect(200);

    expect(optimizer.requests[0]).toEqual({
      title: "Reset password",
      description: null,
      teamStoryPoints: [],
    });
  });

  it("rejects a missing or too long title without asking the model", async () => {
    const team = await createTeam();

    for (const body of [{}, { title: "   " }, { title: "x".repeat(201) }]) {
      const res = await api.post(estimateUrl(team.id)).send(body);
      expect(res.status).toBe(400);
    }
    expect(optimizer.requests).toHaveLength(0);
  });

  it("says when the model has not been trained", async () => {
    const team = await createTeam();
    optimizer.answerWith(() => ({ status: 503, body: { detail: "not trained" } }));

    const res = await api.post(estimateUrl(team.id)).send({ title: "Reset password" });

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/not been trained/);
  });

  it("returns 503 when the optimizer is not running", async () => {
    const team = await createTeam();
    process.env.OPTIMIZER_URL = await unusedUrl();

    const res = await api.post(estimateUrl(team.id)).send({ title: "Reset password" });

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/not reachable/);
  });

  it("returns 502 when the answer is an error or has the wrong shape", async () => {
    const team = await createTeam();

    optimizer.answerWith(() => ({ status: 500, body: { detail: "boom" } }));
    expect((await api.post(estimateUrl(team.id)).send({ title: "A" })).status).toBe(502);

    optimizer.answerWith(() => ({ status: 200, body: { storyPoints: -1, basis: "team" } }));
    expect((await api.post(estimateUrl(team.id)).send({ title: "A" })).status).toBe(502);
  });

  it("does not work on another user's team", async () => {
    const team = await createTeam();
    const stranger = await registerUser("stranger@example.com");

    const res = await stranger.post(estimateUrl(team.id)).send({ title: "Reset password" });

    expect(res.status).toBe(404);
    expect(optimizer.requests).toHaveLength(0);
  });
});
