import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { mockApi } from "./test/mockApi";

const ME = { path: "/auth/me", body: { id: 1, email: "owner@example.com" } };
const ALPHA = { id: 1, name: "Alpha", hoursPerPoint: 2 };
const SQL = { id: 5, name: "SQL" };
const REACT = { id: 6, name: "React" };
const PRIYA = { id: 7, teamId: 1, name: "Priya", weeklyHours: 40, skills: [SQL], leaves: [] };
const RAVI = { id: 8, teamId: 1, name: "Ravi", weeklyHours: 20, skills: [], leaves: [] };
const LEAVE = { id: 30, startDate: "2026-12-09", endDate: "2026-12-11" };

afterEach(() => {
  vi.restoreAllMocks();
});

/** Logs in, chooses Alpha and opens its Team tab. */
async function openTeamTab(routes: Parameters<typeof mockApi>[0]) {
  const calls = mockApi([ME, { path: "/teams", body: [ALPHA] }, { path: "/teams/1/sprints", body: [] }, ...routes]);
  const user = userEvent.setup();
  render(<App />);
  await user.selectOptions(await screen.findByLabelText("Team"), "Alpha");
  await user.click(screen.getByRole("button", { name: "Team" }));
  return { calls, user };
}

const writes = (calls: { method: string }[]) => calls.filter((c) => c.method !== "GET");

describe("Team page", () => {
  it("lists the members with their hours and skills", async () => {
    await openTeamTab([
      { path: "/teams/1/members", body: [PRIYA, RAVI] },
      { path: "/skills", body: [REACT, SQL] },
    ]);

    const priya = await screen.findByRole("listitem", { name: "Priya" });
    expect(priya).toHaveTextContent("40 h/week");
    expect(priya).toHaveTextContent("SQL");
    expect(screen.getByRole("listitem", { name: "Ravi" })).toHaveTextContent("No skills");
  });

  it("adds a member with the chosen skills and shows them in the list", async () => {
    // Given an empty team, until Priya is added
    let members: unknown[] = [];
    const { calls, user } = await openTeamTab([
      { path: "/teams/1/members", body: () => members },
      { path: "/skills", body: [REACT, SQL] },
      {
        method: "POST",
        path: "/teams/1/members",
        status: 201,
        body: () => {
          members = [PRIYA];
          return PRIYA;
        },
      },
    ]);
    expect(await screen.findByText(/No members yet/)).toBeInTheDocument();

    // When the user fills in the form
    await user.type(screen.getByLabelText("Name"), "Priya");
    await user.clear(screen.getByLabelText("Hours per week"));
    await user.type(screen.getByLabelText("Hours per week"), "40");
    await user.click(screen.getByRole("checkbox", { name: "SQL" }));
    await user.click(screen.getByRole("button", { name: "Add member" }));

    // Then exactly this is sent, Priya is listed, and the form is empty again
    expect(writes(calls)).toEqual([
      { method: "POST", path: "/api/teams/1/members", body: { name: "Priya", weeklyHours: 40, skillIds: [5] } },
    ]);
    expect(await screen.findByRole("listitem", { name: "Priya" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("");
  });

  it("edits a member: the form starts with their details and sends the changes", async () => {
    let members = [PRIYA];
    const { calls, user } = await openTeamTab([
      { path: "/teams/1/members", body: () => members },
      { path: "/skills", body: [REACT, SQL] },
      {
        method: "PATCH",
        path: "/teams/1/members/7",
        body: () => {
          members = [{ ...PRIYA, weeklyHours: 30, skills: [REACT] }];
          return members[0];
        },
      },
    ]);

    // When the user edits Priya: 30 hours, React instead of SQL
    await user.click(await screen.findByRole("button", { name: "Edit Priya" }));
    const card = screen.getByRole("listitem", { name: "Priya" });
    expect(within(card).getByLabelText("Name")).toHaveValue("Priya");
    expect(within(card).getByRole("checkbox", { name: "SQL" })).toBeChecked();
    await user.clear(within(card).getByLabelText("Hours per week"));
    await user.type(within(card).getByLabelText("Hours per week"), "30");
    await user.click(within(card).getByRole("checkbox", { name: "SQL" }));
    await user.click(within(card).getByRole("checkbox", { name: "React" }));
    await user.click(within(card).getByRole("button", { name: "Save" }));

    // Then the changes are sent and the card shows them
    expect(writes(calls)).toEqual([
      { method: "PATCH", path: "/api/teams/1/members/7", body: { name: "Priya", weeklyHours: 30, skillIds: [6] } },
    ]);
    const updated = await screen.findByText("30 h/week");
    expect(updated.closest("li")).toHaveTextContent("React");
  });

  it("keeps the edit form open and shows the error when saving fails", async () => {
    const { user } = await openTeamTab([
      { path: "/teams/1/members", body: [PRIYA] },
      { path: "/skills", body: [SQL] },
      { method: "PATCH", path: "/teams/1/members/7", status: 404, body: { error: "Member not found" } },
    ]);

    await user.click(await screen.findByRole("button", { name: "Edit Priya" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Member not found");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("removes a member only after the user confirms", async () => {
    let members = [PRIYA, RAVI];
    const { calls, user } = await openTeamTab([
      { path: "/teams/1/members", body: () => members },
      { path: "/skills", body: [] },
      {
        method: "DELETE",
        path: "/teams/1/members/8",
        status: 204,
        body: () => {
          members = [PRIYA];
        },
      },
    ]);
    const confirm = vi.spyOn(window, "confirm");

    // When the user says no, nothing is sent
    confirm.mockReturnValueOnce(false);
    await user.click(await screen.findByRole("button", { name: "Remove Ravi" }));
    expect(writes(calls)).toEqual([]);

    // When the user says yes, Ravi is removed
    confirm.mockReturnValueOnce(true);
    await user.click(screen.getByRole("button", { name: "Remove Ravi" }));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Tasks planned for them go back to the backlog"));
    expect(writes(calls)).toEqual([{ method: "DELETE", path: "/api/teams/1/members/8", body: undefined }]);
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Ravi" })).not.toBeInTheDocument());
    expect(screen.getByRole("listitem", { name: "Priya" })).toBeInTheDocument();
  });

  it("adds a skill, which can then be chosen for members", async () => {
    let skills = [SQL];
    const { calls, user } = await openTeamTab([
      { path: "/teams/1/members", body: [] },
      { path: "/skills", body: () => skills },
      {
        method: "POST",
        path: "/skills",
        status: 201,
        body: () => {
          skills = [REACT, SQL];
          return REACT;
        },
      },
    ]);

    await user.type(await screen.findByLabelText("New skill"), "React");
    await user.click(screen.getByRole("button", { name: "Add skill" }));

    expect(writes(calls)).toEqual([{ method: "POST", path: "/api/skills", body: { name: "React" } }]);
    expect(await screen.findByRole("checkbox", { name: "React" })).toBeInTheDocument();
    expect(screen.getByLabelText("New skill")).toHaveValue("");
  });
});

describe("Member leave", () => {
  it("shows each member's leave, or that they have none", async () => {
    const oneDay = { id: 31, startDate: "2026-12-21", endDate: "2026-12-21" };
    await openTeamTab([
      { path: "/teams/1/members", body: [{ ...PRIYA, leaves: [LEAVE, oneDay] }, RAVI] },
      { path: "/skills", body: [] },
    ]);

    const priya = await screen.findByRole("region", { name: "Leave of Priya" });
    expect(priya).toHaveTextContent("2026-12-09 → 2026-12-11");
    // A one-day leave shows the date once
    expect(within(priya).getByText("2026-12-21")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Leave of Ravi" })).toHaveTextContent("No leave");
  });

  it("adds leave for a member and shows it", async () => {
    let members: unknown[] = [PRIYA];
    const { calls, user } = await openTeamTab([
      { path: "/teams/1/members", body: () => members },
      { path: "/skills", body: [] },
      {
        method: "POST",
        path: "/teams/1/members/7/leaves",
        status: 201,
        body: () => {
          members = [{ ...PRIYA, leaves: [LEAVE] }];
          return { ...LEAVE, memberId: 7 };
        },
      },
    ]);

    // When the user opens the form and picks the dates
    await user.click(await screen.findByRole("button", { name: "Add leave for Priya" }));
    const leave = screen.getByRole("region", { name: "Leave of Priya" });
    await user.type(within(leave).getByLabelText("From"), "2026-12-09");
    await user.type(within(leave).getByLabelText("To"), "2026-12-11");
    await user.click(within(leave).getByRole("button", { name: "Save leave" }));

    // Then exactly these dates are sent, the leave is listed and the form closes
    expect(writes(calls)).toEqual([
      {
        method: "POST",
        path: "/api/teams/1/members/7/leaves",
        body: { startDate: "2026-12-09", endDate: "2026-12-11" },
      },
    ]);
    expect(await within(leave).findByText("2026-12-09 → 2026-12-11")).toBeInTheDocument();
    expect(within(leave).queryByLabelText("From")).not.toBeInTheDocument();
  });

  it("keeps the form open and shows the error when the leave overlaps", async () => {
    const { user } = await openTeamTab([
      { path: "/teams/1/members", body: [{ ...PRIYA, leaves: [LEAVE] }] },
      { path: "/skills", body: [] },
      {
        method: "POST",
        path: "/teams/1/members/7/leaves",
        status: 409,
        body: { error: "Priya is already on leave on some of these days", overlapsWith: LEAVE },
      },
    ]);

    await user.click(await screen.findByRole("button", { name: "Add leave for Priya" }));
    await user.type(screen.getByLabelText("From"), "2026-12-10");
    await user.type(screen.getByLabelText("To"), "2026-12-15");
    await user.click(screen.getByRole("button", { name: "Save leave" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Priya is already on leave on some of these days");
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-10");
  });

  it("closes the form without sending anything on Cancel", async () => {
    const { calls, user } = await openTeamTab([
      { path: "/teams/1/members", body: [PRIYA] },
      { path: "/skills", body: [] },
    ]);

    await user.click(await screen.findByRole("button", { name: "Add leave for Priya" }));
    await user.type(screen.getByLabelText("From"), "2026-12-10");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });

  it("removes a leave", async () => {
    let members = [{ ...PRIYA, leaves: [LEAVE] }];
    const { calls, user } = await openTeamTab([
      { path: "/teams/1/members", body: () => members },
      { path: "/skills", body: [] },
      {
        method: "DELETE",
        path: "/teams/1/members/7/leaves/30",
        status: 204,
        body: () => {
          members = [PRIYA];
        },
      },
    ]);

    await user.click(
      await screen.findByRole("button", { name: "Remove leave 2026-12-09 → 2026-12-11 of Priya" }),
    );

    expect(writes(calls)).toEqual([
      { method: "DELETE", path: "/api/teams/1/members/7/leaves/30", body: undefined },
    ]);
    expect(await screen.findByText("No leave")).toBeInTheDocument();
  });
});

describe("New team", () => {
  it("lets a new user create their first team and opens its Team tab", async () => {
    // Given a user with no teams, until one is created
    let teams: unknown[] = [];
    const calls = mockApi([
      ME,
      { path: "/teams", body: () => teams },
      { path: "/teams/1/members", body: [] },
      { path: "/skills", body: [] },
      {
        method: "POST",
        path: "/teams",
        status: 201,
        body: () => {
          teams = [ALPHA];
          return ALPHA;
        },
      },
    ]);
    const user = userEvent.setup();
    render(<App />);

    // When they fill in the new team form
    await user.type(await screen.findByLabelText("Team name"), "Alpha");
    await user.clear(screen.getByLabelText("Hours per story point"));
    await user.type(screen.getByLabelText("Hours per story point"), "2");
    await user.click(screen.getByRole("button", { name: "Create team" }));

    // Then the team is created and its (empty) Team tab is open
    expect(writes(calls)).toEqual([{ method: "POST", path: "/api/teams", body: { name: "Alpha", hoursPerPoint: 2 } }]);
    expect(await screen.findByText(/No members yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Team" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the error when the name is already taken", async () => {
    mockApi([
      ME,
      { path: "/teams", body: [] },
      { method: "POST", path: "/teams", status: 409, body: { error: "You already have a team with this name" } },
    ]);
    const user = userEvent.setup();
    render(<App />);

    await user.type(await screen.findByLabelText("Team name"), "Alpha");
    await user.click(screen.getByRole("button", { name: "Create team" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You already have a team with this name");
  });
});
