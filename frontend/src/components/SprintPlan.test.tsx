import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/mockApi";
import { SprintPlan } from "./SprintPlan";

const TEAM = { id: 1, name: "Alpha", hoursPerPoint: 2 };
const SPRINT = { id: 10, teamId: 1, name: "Sprint 1", startDate: "2026-12-07", endDate: "2026-12-18" };
const PLAN_URL = "/teams/1/sprints/10/plan";

const SAVED_PLAN = {
  sprintId: 10,
  assignments: [
    { taskId: 4, taskTitle: "Login page", memberId: 1, memberName: "Asha", hours: 10 },
    { taskId: 5, taskTitle: "Logout button", memberId: 1, memberName: "Asha", hours: 16 },
  ],
  memberLoad: [
    { memberId: 1, memberName: "Asha", plannedHours: 26, availableHours: 80, leaveDays: 0 },
    { memberId: 2, memberName: "Ben", plannedHours: 0, availableHours: 40, leaveDays: 0 },
  ],
};

const NOT_PLANNED = {
  sprintId: 10,
  assignments: [],
  memberLoad: SAVED_PLAN.memberLoad.map((m) => ({ ...m, plannedHours: 0 })),
};

describe("SprintPlan", () => {
  it("shows how many working days a member is on leave, only for members on leave", async () => {
    // Given Ben on leave for 3 days of the sprint (his hours already exclude them)
    const memberLoad = [
      SAVED_PLAN.memberLoad[0],
      { memberId: 2, memberName: "Ben", plannedHours: 0, availableHours: 28, leaveDays: 3 },
    ];
    mockApi([{ path: PLAN_URL, body: { ...SAVED_PLAN, memberLoad } }]);

    render(<SprintPlan team={TEAM} sprint={SPRINT} />);

    const ben = await screen.findByRole("article", { name: "Ben" });
    expect(ben).toHaveTextContent("0 of 28 h (0%)");
    expect(ben).toHaveTextContent("On leave 3 working days");
    expect(screen.getByRole("article", { name: "Asha" })).not.toHaveTextContent("On leave");
  });

  it("shows each member's tasks and how full they are", async () => {
    mockApi([{ path: PLAN_URL, body: SAVED_PLAN }]);

    render(<SprintPlan team={TEAM} sprint={SPRINT} />);

    const asha = await screen.findByRole("article", { name: "Asha" });
    expect(asha).toHaveTextContent("26 of 80 h (33%)");
    expect(within(asha).getByText("Login page")).toBeInTheDocument();
    expect(within(asha).getByText("16 h")).toBeInTheDocument();
    const ben = screen.getByRole("article", { name: "Ben" });
    expect(ben).toHaveTextContent("0 of 40 h (0%)");
    expect(ben).toHaveTextContent("No tasks");
  });

  it("plans the sprint and explains every task that was left out", async () => {
    // Given a sprint that is not planned yet
    const calls = mockApi([
      { path: PLAN_URL, body: NOT_PLANNED },
      {
        method: "POST",
        path: PLAN_URL,
        body: {
          ...SAVED_PLAN,
          status: "optimal",
          unplanned: [
            { taskId: 6, taskTitle: "Dark mode", reason: "no_story_points", message: "Estimate it first." },
            { taskId: 7, taskTitle: "Huge rewrite", reason: "too_big", message: "Split it into smaller tasks." },
          ],
        },
      },
    ]);
    const user = userEvent.setup();
    render(<SprintPlan team={TEAM} sprint={SPRINT} />);
    expect(await screen.findByText("Not planned yet.")).toBeInTheDocument();

    // When the user plans it
    await user.click(screen.getByRole("button", { name: "Plan sprint" }));

    // Then the plan is shown, with a reason for each task left out
    expect(calls).toContainEqual({ method: "POST", path: `/api${PLAN_URL}`, body: undefined });
    expect(await screen.findByRole("article", { name: "Asha" })).toHaveTextContent("26 of 80 h");
    const notPlanned = screen.getByRole("region", { name: "Not planned" });
    expect(notPlanned).toHaveTextContent("Dark mode");
    expect(notPlanned).toHaveTextContent("No estimate");
    expect(notPlanned).toHaveTextContent("Huge rewrite");
    expect(notPlanned).toHaveTextContent("Too big");
    expect(notPlanned).toHaveTextContent("Split it into smaller tasks.");
    expect(screen.getByRole("button", { name: "Plan again" })).toBeEnabled();
  });

  it("keeps the saved plan on screen and shows the reason when planning fails", async () => {
    // Given a saved plan, and an optimizer that is not running
    mockApi([
      { path: PLAN_URL, body: SAVED_PLAN },
      {
        method: "POST",
        path: PLAN_URL,
        status: 503,
        body: { error: "The optimizer is not reachable. Start it and try again." },
      },
    ]);
    const user = userEvent.setup();
    render(<SprintPlan team={TEAM} sprint={SPRINT} />);

    // When the user plans again
    await user.click(await screen.findByRole("button", { name: "Plan again" }));

    // Then the error is shown and the saved plan is still there
    expect(await screen.findByRole("alert")).toHaveTextContent("The optimizer is not reachable");
    expect(screen.getByRole("article", { name: "Asha" })).toHaveTextContent("Login page");
  });
});