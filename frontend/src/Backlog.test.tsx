import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { Task } from "./api";
import { mockApi } from "./test/mockApi";

const ME = { path: "/auth/me", body: { id: 1, email: "owner@example.com" } };
const ALPHA = { id: 1, name: "Alpha", hoursPerPoint: 2 };
const SQL = { id: 5, name: "SQL" };
const REACT = { id: 6, name: "React" };

const task = (id: number, title: string, extra: Partial<Task> = {}): Task => ({
  id,
  teamId: 1,
  title,
  description: null,
  priority: 2,
  deadline: null,
  storyPoints: null,
  requiredSkillId: null,
  dependsOn: [],
  ...extra,
});

const DESIGN = task(10, "Design database", { priority: 1, storyPoints: 5, requiredSkillId: 5, deadline: "2026-12-20" });
const SCREENS = task(11, "Build screens", { dependsOn: [10] });

afterEach(() => {
  vi.restoreAllMocks();
});

/** Logs in, chooses Alpha and opens its Backlog tab. */
async function openBacklog(routes: Parameters<typeof mockApi>[0]) {
  const calls = mockApi([ME, { path: "/teams", body: [ALPHA] }, { path: "/teams/1/sprints", body: [] }, ...routes]);
  const user = userEvent.setup();
  render(<App />);
  await user.selectOptions(await screen.findByLabelText("Team"), "Alpha");
  await user.click(screen.getByRole("button", { name: "Backlog" }));
  return { calls, user };
}

const writes = (calls: { method: string }[]) => calls.filter((c) => c.method !== "GET");

describe("Backlog page", () => {
  it("lists the tasks with their estimate, priority, skill, deadline and dependencies", async () => {
    await openBacklog([
      { path: "/teams/1/tasks", body: [DESIGN, SCREENS] },
      { path: "/skills", body: [REACT, SQL] },
    ]);

    const design = await screen.findByRole("listitem", { name: "Design database" });
    expect(design).toHaveTextContent("5 points");
    expect(design).toHaveTextContent("Priority 1 · Highest");
    expect(design).toHaveTextContent("Needs SQL");
    expect(design).toHaveTextContent("Due 2026-12-20");
    const screens = screen.getByRole("listitem", { name: "Build screens" });
    expect(screens).toHaveTextContent("No estimate");
    expect(screens).toHaveTextContent("Waits for: Design database");
    expect(screen.getByText(/1 without story points/)).toBeInTheDocument();
  });

  it("adds a task, sending empty optional fields as null", async () => {
    let tasks: unknown[] = [DESIGN];
    const created = task(12, "Write tests", { storyPoints: 3, dependsOn: [10] });
    const { calls, user } = await openBacklog([
      { path: "/teams/1/tasks", body: () => tasks },
      { path: "/skills", body: [SQL] },
      {
        method: "POST",
        path: "/teams/1/tasks",
        status: 201,
        body: () => {
          tasks = [DESIGN, created];
          return created;
        },
      },
    ]);

    // When the user fills in only the title, story points and a dependency
    await user.type(await screen.findByLabelText("Title"), "Write tests");
    await user.type(screen.getByLabelText("Story points"), "3");
    await user.click(screen.getByRole("checkbox", { name: "Design database" }));
    await user.click(screen.getByRole("button", { name: "Add task" }));

    // Then exactly this is sent, the task is listed, and the form is empty again
    expect(writes(calls)).toEqual([
      {
        method: "POST",
        path: "/api/teams/1/tasks",
        body: {
          title: "Write tests",
          description: null,
          priority: 2,
          storyPoints: 3,
          deadline: null,
          requiredSkillId: null,
          dependsOn: [10],
        },
      },
    ]);
    expect(await screen.findByRole("listitem", { name: "Write tests" })).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("");
  });

  it("gives a task story points through Edit", async () => {
    let tasks = [SCREENS];
    const { calls, user } = await openBacklog([
      { path: "/teams/1/tasks", body: () => tasks },
      { path: "/skills", body: [SQL] },
      {
        method: "PATCH",
        path: "/teams/1/tasks/11",
        body: () => {
          tasks = [{ ...SCREENS, storyPoints: 8 }];
          return tasks[0];
        },
      },
    ]);

    // When the user edits "Build screens": the form starts with its details
    await user.click(await screen.findByRole("button", { name: "Edit Build screens" }));
    const card = screen.getByRole("listitem", { name: "Build screens" });
    expect(within(card).getByLabelText("Title")).toHaveValue("Build screens");
    expect(within(card).getByLabelText("Story points")).toHaveValue(null);
    // A task is not offered as its own dependency
    expect(within(card).queryByRole("checkbox", { name: "Build screens" })).not.toBeInTheDocument();
    await user.type(within(card).getByLabelText("Story points"), "8");
    await user.click(within(card).getByRole("button", { name: "Save" }));

    // Then all its fields are sent, with the new estimate, and the card shows it
    expect(writes(calls)).toEqual([
      {
        method: "PATCH",
        path: "/api/teams/1/tasks/11",
        body: {
          title: "Build screens",
          description: null,
          priority: 2,
          storyPoints: 8,
          deadline: null,
          requiredSkillId: null,
          dependsOn: [10],
        },
      },
    ]);
    expect(await screen.findByText("8 points")).toBeInTheDocument();
  });

  it("keeps the form open and explains a dependency loop", async () => {
    const { user } = await openBacklog([
      { path: "/teams/1/tasks", body: [DESIGN, SCREENS] },
      { path: "/skills", body: [SQL] },
      {
        method: "PATCH",
        path: "/teams/1/tasks/10",
        status: 409,
        body: { error: "This would create a dependency loop", loop: [10, 11, 10] },
      },
    ]);

    await user.click(await screen.findByRole("button", { name: "Edit Design database" }));
    const card = screen.getByRole("listitem", { name: "Design database" });
    await user.click(within(card).getByRole("checkbox", { name: "Build screens" }));
    await user.click(within(card).getByRole("button", { name: "Save" }));

    expect(await within(card).findByRole("alert")).toHaveTextContent("This would create a dependency loop");
    expect(within(card).getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("deletes a task only after the user confirms", async () => {
    let tasks = [DESIGN, SCREENS];
    const { calls, user } = await openBacklog([
      { path: "/teams/1/tasks", body: () => tasks },
      { path: "/skills", body: [SQL] },
      {
        method: "DELETE",
        path: "/teams/1/tasks/11",
        status: 204,
        body: () => {
          tasks = [DESIGN];
        },
      },
    ]);
    const confirm = vi.spyOn(window, "confirm");

    confirm.mockReturnValueOnce(false);
    await user.click(await screen.findByRole("button", { name: "Delete Build screens" }));
    expect(writes(calls)).toEqual([]);

    confirm.mockReturnValueOnce(true);
    await user.click(screen.getByRole("button", { name: "Delete Build screens" }));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("taken out of sprint plans"));
    expect(writes(calls)).toEqual([{ method: "DELETE", path: "/api/teams/1/tasks/11", body: undefined }]);
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Build screens" })).not.toBeInTheDocument());
  });

  it("suggests story points from the title and description, and lets the user change them", async () => {
    const { calls, user } = await openBacklog([
      { path: "/teams/1/tasks", body: [DESIGN] },
      { path: "/skills", body: [SQL] },
      { method: "POST", path: "/teams/1/tasks/estimate", body: { storyPoints: 5, basis: "team" } },
    ]);

    // The button needs a title first
    const suggest = await screen.findByRole("button", { name: "Suggest points" });
    expect(suggest).toBeDisabled();
    await user.type(screen.getByLabelText("Title"), "Reset password");
    await user.type(screen.getByLabelText("Description"), "Email a reset link");
    await user.click(suggest);

    // The suggestion fills in the story points and says where it came from
    expect(await screen.findByText(/on your team's scale/)).toBeInTheDocument();
    expect(screen.getByLabelText("Story points")).toHaveValue(5);
    expect(writes(calls)).toEqual([
      {
        method: "POST",
        path: "/api/teams/1/tasks/estimate",
        body: { title: "Reset password", description: "Email a reset link" },
      },
    ]);

    // Changing the points by hand removes the note
    await user.clear(screen.getByLabelText("Story points"));
    await user.type(screen.getByLabelText("Story points"), "3");
    expect(screen.queryByText(/on your team's scale/)).not.toBeInTheDocument();
  });

  it("explains when suggestions are not available", async () => {
    const { user } = await openBacklog([
      { path: "/teams/1/tasks", body: [] },
      { path: "/skills", body: [] },
      {
        method: "POST",
        path: "/teams/1/tasks/estimate",
        status: 503,
        body: { error: "Story point suggestions are not set up yet: the model has not been trained." },
      },
    ]);

    await user.type(await screen.findByLabelText("Title"), "Reset password");
    await user.click(screen.getByRole("button", { name: "Suggest points" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("not been trained");
    expect(screen.getByLabelText("Story points")).toHaveValue(null);
  });
});
