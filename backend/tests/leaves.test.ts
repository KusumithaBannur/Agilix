import { beforeEach, describe, expect, it } from "vitest";
import { pool } from "../src/db.js";
import { api, createTeam, registerUser, resetDatabase } from "./helpers.js";

beforeEach(resetDatabase);

async function createMember(teamId: number, name = "Priya") {
  const res = await api
    .post(`/api/teams/${teamId}/members`)
    .send({ name, weeklyHours: 40 })
    .expect(201);
  return res.body as { id: number };
}

function leavesUrl(teamId: number, memberId: number) {
  return `/api/teams/${teamId}/members/${memberId}/leaves`;
}

async function addLeave(teamId: number, memberId: number, startDate: string, endDate: string) {
  const res = await api.post(leavesUrl(teamId, memberId)).send({ startDate, endDate }).expect(201);
  return res.body as { id: number; memberId: number; startDate: string; endDate: string };
}

describe("POST /api/teams/:teamId/members/:memberId/leaves", () => {
  it("adds leave, and the member list shows it sorted by date", async () => {
    // Given Priya in a team
    const team = await createTeam();
    const priya = await createMember(team.id);

    // When we add two leaves, the later one first
    const res = await api
      .post(leavesUrl(team.id, priya.id))
      .send({ startDate: "2026-12-21", endDate: "2026-12-24" });
    const earlier = await addLeave(team.id, priya.id, "2026-12-09", "2026-12-09");

    // Then each is saved and returned
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(Number),
      memberId: priya.id,
      startDate: "2026-12-21",
      endDate: "2026-12-24",
    });

    // And the member list has both, earliest first
    const members = await api.get(`/api/teams/${team.id}/members`).expect(200);
    expect(members.body[0].leaves).toEqual([
      { id: earlier.id, startDate: "2026-12-09", endDate: "2026-12-09" },
      { id: res.body.id, startDate: "2026-12-21", endDate: "2026-12-24" },
    ]);
  });

  it("refuses dates in the wrong format, an end before the start and leave over a year long", async () => {
    const team = await createTeam();
    const priya = await createMember(team.id);
    const url = leavesUrl(team.id, priya.id);

    const wrongFormat = await api.post(url).send({ startDate: "09/12/2026", endDate: "2026-12-10" });
    const notADay = await api.post(url).send({ startDate: "2026-02-30", endDate: "2026-03-02" });
    const backwards = await api.post(url).send({ startDate: "2026-12-10", endDate: "2026-12-09" });
    const tooLong = await api.post(url).send({ startDate: "2026-01-01", endDate: "2027-01-02" });
    const missing = await api.post(url).send({ startDate: "2026-12-10" });

    for (const res of [wrongFormat, notADay, backwards, tooLong, missing]) {
      expect(res.status).toBe(400);
    }
    expect(backwards.body.details).toEqual([
      { field: "endDate", message: "End date cannot be before the start date" },
    ]);
    expect(tooLong.body.details).toEqual([
      { field: "endDate", message: "Leave can be at most 366 days" },
    ]);
    // A full year (2028 has 366 days) is allowed
    await addLeave(team.id, priya.id, "2028-01-01", "2028-12-31");
  });

  it("refuses leave that overlaps leave the member already has", async () => {
    // Given Priya on leave from Wednesday 9 to Friday 11 December
    const team = await createTeam();
    const priya = await createMember(team.id);
    const existing = await addLeave(team.id, priya.id, "2026-12-09", "2026-12-11");

    // When we add leave that shares one day with it
    const res = await api
      .post(leavesUrl(team.id, priya.id))
      .send({ startDate: "2026-12-11", endDate: "2026-12-15" });

    // Then it is refused, saying which leave it overlaps
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: "Priya is already on leave on some of these days",
      overlapsWith: { id: existing.id, startDate: "2026-12-09", endDate: "2026-12-11" },
    });

    // But leave right before and right after is fine, and so is the same days for someone else
    await addLeave(team.id, priya.id, "2026-12-07", "2026-12-08");
    await addLeave(team.id, priya.id, "2026-12-12", "2026-12-15");
    const ravi = await createMember(team.id, "Ravi");
    await addLeave(team.id, ravi.id, "2026-12-09", "2026-12-11");
  });

  it("answers 404 for a member who does not exist or is in another team", async () => {
    const team = await createTeam("Alpha");
    const other = await createTeam("Beta");
    const priya = await createMember(team.id);
    const body = { startDate: "2026-12-09", endDate: "2026-12-10" };

    const unknown = await api.post(leavesUrl(team.id, 999999)).send(body);
    const wrongTeam = await api.post(leavesUrl(other.id, priya.id)).send(body);

    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: "Member not found" });
    expect(wrongTeam.status).toBe(404);
    const { rows } = await pool.query("SELECT 1 FROM member_leaves");
    expect(rows).toHaveLength(0);
  });

  it("answers 404 to another user, without changing anything", async () => {
    const team = await createTeam();
    const priya = await createMember(team.id);
    const stranger = await registerUser("stranger@example.com");

    const res = await stranger
      .post(leavesUrl(team.id, priya.id))
      .send({ startDate: "2026-12-09", endDate: "2026-12-10" });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Team not found" });
    const { rows } = await pool.query("SELECT 1 FROM member_leaves");
    expect(rows).toHaveLength(0);
  });
});

describe("DELETE /api/teams/:teamId/members/:memberId/leaves/:leaveId", () => {
  it("deletes the leave", async () => {
    const team = await createTeam();
    const priya = await createMember(team.id);
    const leave = await addLeave(team.id, priya.id, "2026-12-09", "2026-12-10");

    const res = await api.delete(`${leavesUrl(team.id, priya.id)}/${leave.id}`);

    expect(res.status).toBe(204);
    const members = await api.get(`/api/teams/${team.id}/members`).expect(200);
    expect(members.body[0].leaves).toEqual([]);
    // Deleting it again finds nothing
    await api.delete(`${leavesUrl(team.id, priya.id)}/${leave.id}`).expect(404);
  });

  it("answers 404 for leave of another member, and keeps it", async () => {
    // Given leave that belongs to Ravi
    const team = await createTeam();
    const priya = await createMember(team.id, "Priya");
    const ravi = await createMember(team.id, "Ravi");
    const leave = await addLeave(team.id, ravi.id, "2026-12-09", "2026-12-10");

    // When we try to delete it as if it were Priya's
    const res = await api.delete(`${leavesUrl(team.id, priya.id)}/${leave.id}`);

    // Then nothing is deleted
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Leave not found" });
    const members = await api.get(`/api/teams/${team.id}/members`).expect(200);
    expect(members.body[1].leaves).toHaveLength(1);
  });

  it("answers 400 for a leave id that is not a positive whole number", async () => {
    const team = await createTeam();
    const priya = await createMember(team.id);

    const res = await api.delete(`${leavesUrl(team.id, priya.id)}/abc`);

    expect(res.status).toBe(400);
  });

  it("is removed together with the member", async () => {
    const team = await createTeam();
    const priya = await createMember(team.id);
    await addLeave(team.id, priya.id, "2026-12-09", "2026-12-10");

    await api.delete(`/api/teams/${team.id}/members/${priya.id}`).expect(204);

    const { rows } = await pool.query("SELECT 1 FROM member_leaves");
    expect(rows).toHaveLength(0);
  });
});
