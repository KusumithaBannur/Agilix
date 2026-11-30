import { beforeEach, describe, expect, it } from "vitest";
import { api, createTeam, resetDatabase } from "./helpers.js";

beforeEach(resetDatabase);

async function createSprint(teamId: number, name: string, startDate: string, endDate: string) {
  const res = await api
    .post(`/api/teams/${teamId}/sprints`)
    .send({ name, startDate, endDate })
    .expect(201);
  return res.body as { id: number; name: string; startDate: string; endDate: string };
}

describe("POST /api/teams/:teamId/sprints", () => {
  it("creates a sprint and keeps the dates exactly as sent", async () => {
    // Given a team
    const team = await createTeam();

    // When we create a two-week sprint
    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Sprint 1", startDate: "2026-12-01", endDate: "2026-12-14" });

    // Then it is saved with the same dates (not shifted by the time zone)
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      teamId: team.id,
      name: "Sprint 1",
      startDate: "2026-12-01",
      endDate: "2026-12-14",
    });
  });

  it("allows a one-day sprint", async () => {
    const team = await createTeam();

    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Hotfix day", startDate: "2026-12-01", endDate: "2026-12-01" });

    expect(res.status).toBe(201);
  });

  it("rejects an end date before the start date", async () => {
    const team = await createTeam();

    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Backwards", startDate: "2026-12-14", endDate: "2026-12-01" });

    expect(res.status).toBe(400);
    expect(res.body.details).toContainEqual(expect.objectContaining({ field: "endDate" }));
  });

  it("rejects dates in the wrong format", async () => {
    const team = await createTeam();

    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Sprint 1", startDate: "01-12-2026", endDate: "2026-12-14" });

    expect(res.status).toBe(400);
    expect(res.body.details).toContainEqual(expect.objectContaining({ field: "startDate" }));
  });

  it("refuses a sprint that overlaps an existing one and says which one", async () => {
    // Given Sprint 1 runs from 1 to 14 December
    const team = await createTeam();
    const sprint1 = await createSprint(team.id, "Sprint 1", "2026-12-01", "2026-12-14");

    // When Sprint 2 starts on 10 December, before Sprint 1 ends
    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Sprint 2", startDate: "2026-12-10", endDate: "2026-12-24" });

    // Then it is refused and the response names Sprint 1
    expect(res.status).toBe(409);
    expect(res.body.overlapsWith).toEqual({ ...sprint1, teamId: team.id });
  });

  it("counts sharing a single day as an overlap", async () => {
    // Given Sprint 1 ends on 14 December
    const team = await createTeam();
    await createSprint(team.id, "Sprint 1", "2026-12-01", "2026-12-14");

    // When Sprint 2 starts on that same day
    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Sprint 2", startDate: "2026-12-14", endDate: "2026-12-28" });

    // Then it is refused, because one day cannot belong to two sprints
    expect(res.status).toBe(409);
  });

  it("refuses a sprint that completely contains an existing one", async () => {
    const team = await createTeam();
    await createSprint(team.id, "Short", "2026-12-05", "2026-12-07");

    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Long", startDate: "2026-12-01", endDate: "2026-12-31" });

    expect(res.status).toBe(409);
  });

  it("allows a sprint that starts the day after the previous one ends", async () => {
    const team = await createTeam();
    await createSprint(team.id, "Sprint 1", "2026-12-01", "2026-12-14");

    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Sprint 2", startDate: "2026-12-15", endDate: "2026-12-28" });

    expect(res.status).toBe(201);
  });

  it("allows different teams to have sprints on the same dates", async () => {
    // Given team Alpha has a sprint in early December
    const alpha = await createTeam("Alpha");
    const beta = await createTeam("Beta");
    await createSprint(alpha.id, "Sprint 1", "2026-12-01", "2026-12-14");

    // When team Beta plans a sprint on the same dates
    const res = await api
      .post(`/api/teams/${beta.id}/sprints`)
      .send({ name: "Sprint 1", startDate: "2026-12-01", endDate: "2026-12-14" });

    // Then it is allowed, because overlaps only matter within one team
    expect(res.status).toBe(201);
  });

  it("rejects a duplicate sprint name in the same team", async () => {
    const team = await createTeam();
    await createSprint(team.id, "Sprint 1", "2026-12-01", "2026-12-14");

    const res = await api
      .post(`/api/teams/${team.id}/sprints`)
      .send({ name: "Sprint 1", startDate: "2027-01-01", endDate: "2027-01-14" });

    expect(res.status).toBe(409);
  });

  it("returns 404 when the team does not exist", async () => {
    const res = await api
      .post("/api/teams/999999/sprints")
      .send({ name: "Sprint 1", startDate: "2026-12-01", endDate: "2026-12-14" });

    expect(res.status).toBe(404);
  });
});

describe("GET /api/teams/:teamId/sprints", () => {
  it("lists a team's sprints in date order", async () => {
    // Given sprints created out of order
    const team = await createTeam();
    await createSprint(team.id, "Sprint 2", "2026-12-15", "2026-12-28");
    await createSprint(team.id, "Sprint 1", "2026-12-01", "2026-12-14");

    // When we list them
    const res = await api.get(`/api/teams/${team.id}/sprints`);

    // Then the earliest comes first
    expect(res.status).toBe(200);
    expect(res.body.map((sprint: { name: string }) => sprint.name)).toEqual(["Sprint 1", "Sprint 2"]);
  });

  it("returns 404 when the team does not exist", async () => {
    const res = await api.get("/api/teams/999999/sprints");

    expect(res.status).toBe(404);
  });
});