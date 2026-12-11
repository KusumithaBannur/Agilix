import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { mockApi } from "./test/mockApi";

const ME = { path: "/auth/me", body: { id: 1, email: "owner@example.com" } };
const ALPHA = { id: 1, name: "Alpha", hoursPerPoint: 2 };
const SQL = { id: 5, name: "SQL" };
const REACT = { id: 6, name: "React" };
const PRIYA = { id: 7, teamId: 1, name: "Priya", weeklyHours: 40, skills: [SQL] };
const RAVI = { id: 8, teamId: 1, name: "Ravi", weeklyHours: 20, skills: [] };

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
