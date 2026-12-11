import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { mockApi, mockServerDown } from "./test/mockApi";

const TEAMS = [
  { id: 1, name: "Alpha", hoursPerPoint: 2 },
  { id: 2, name: "Beta", hoursPerPoint: 3 },
];

// Every test starts logged in, unless it says otherwise.
const ME = { path: "/auth/me", body: { id: 1, email: "owner@example.com" } };

const SPRINT_1 = { id: 10, teamId: 1, name: "Sprint 1", startDate: "2026-12-07", endDate: "2026-12-18" };
const EMPTY_PLAN = { sprintId: 10, assignments: [], memberLoad: [] };

describe("App", () => {
  it("lists the teams and shows a team's sprints once it is chosen", async () => {
    // Given two teams, and a sprint in Alpha
    mockApi([
      ME,
      { path: "/teams", body: TEAMS },
      { path: "/teams/1/sprints", body: [SPRINT_1] },
    ]);
    const user = userEvent.setup();
    render(<App />);

    // When the user chooses Alpha
    await user.selectOptions(await screen.findByLabelText("Team"), "Alpha");

    // Then Alpha's sprint is listed with its dates
    expect(await screen.findByRole("button", { name: /Sprint 1/ })).toHaveTextContent(
      "2026-12-07 → 2026-12-18",
    );
  });

  it("says clearly when the backend is not running", async () => {
    mockServerDown();

    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot reach the server");
  });

  it("explains what to do when there are no teams yet", async () => {
    mockApi([ME, { path: "/teams", body: [] }]);

    render(<App />);

    expect(await screen.findByText(/No teams yet/)).toBeInTheDocument();
  });
});

describe("New sprint form", () => {
  async function openAlpha(routes: Parameters<typeof mockApi>[0]) {
    const calls = mockApi([ME, { path: "/teams", body: TEAMS }, ...routes]);
    const user = userEvent.setup();
    render(<App />);
    await user.selectOptions(await screen.findByLabelText("Team"), "Alpha");
    return { calls, user };
  }

  async function fillIn(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText("Name"), "Sprint 1");
    await user.type(screen.getByLabelText("Start"), "2026-12-07");
    await user.type(screen.getByLabelText("End"), "2026-12-18");
    await user.click(screen.getByRole("button", { name: "Create sprint" }));
  }

  it("creates a sprint, lists it and opens its plan", async () => {
    // Given Alpha has no sprints until one is created
    let sprints: unknown[] = [];
    const { calls, user } = await openAlpha([
      { path: "/teams/1/sprints", body: () => sprints },
      {
        method: "POST",
        path: "/teams/1/sprints",
        status: 201,
        body: () => {
          sprints = [SPRINT_1];
          return SPRINT_1;
        },
      },
      { path: "/teams/1/sprints/10/plan", body: EMPTY_PLAN },
    ]);
    expect(await screen.findByText("No sprints yet.")).toBeInTheDocument();

    // When the user fills in the form
    await fillIn(user);

    // Then the backend got the sprint, and it is listed and opened
    expect(calls).toContainEqual({
      method: "POST",
      path: "/api/teams/1/sprints",
      body: { name: "Sprint 1", startDate: "2026-12-07", endDate: "2026-12-18" },
    });
    expect(await screen.findByRole("button", { name: /Sprint 1/ })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByRole("heading", { name: "Sprint 1" })).toBeInTheDocument();
  });

  it("shows the backend's message when the sprint overlaps another one", async () => {
    const { user } = await openAlpha([
      { path: "/teams/1/sprints", body: [] },
      {
        method: "POST",
        path: "/teams/1/sprints",
        status: 409,
        body: { error: "This sprint overlaps another sprint of this team" },
      },
    ]);

    await fillIn(user);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This sprint overlaps another sprint of this team",
    );
  });
});