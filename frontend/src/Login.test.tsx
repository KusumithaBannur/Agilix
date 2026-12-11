import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "./App";
import { mockApi } from "./test/mockApi";

const OWNER = { id: 1, email: "owner@example.com" };
const NOT_LOGGED_IN = { path: "/auth/me", status: 401, body: { error: "Log in to continue" } };
const TEAMS = { path: "/teams", body: [{ id: 1, name: "Alpha", hoursPerPoint: 2 }] };

async function fillIn(user: ReturnType<typeof userEvent.setup>, email: string, password: string) {
  await user.type(screen.getByLabelText("Email"), email);
  await user.type(screen.getByLabelText("Password"), password);
}

describe("Login", () => {
  it("shows the login page when nobody is logged in, and the teams after logging in", async () => {
    // Given nobody is logged in
    const calls = mockApi([NOT_LOGGED_IN, TEAMS, { method: "POST", path: "/auth/login", body: OWNER }]);
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();

    // When the user logs in
    await fillIn(user, "owner@example.com", "correct-horse-battery");
    await user.click(screen.getByRole("button", { name: "Log in" }));

    // Then the backend got the email and password, and the user's teams are shown
    expect(calls).toContainEqual({
      method: "POST",
      path: "/api/auth/login",
      body: { email: "owner@example.com", password: "correct-horse-battery" },
    });
    expect(await screen.findByLabelText("Team")).toBeInTheDocument();
    expect(screen.getByText("owner@example.com")).toBeInTheDocument();
  });

  it("stays on the login page and says why when the password is wrong", async () => {
    mockApi([
      NOT_LOGGED_IN,
      { method: "POST", path: "/auth/login", status: 401, body: { error: "Wrong email or password" } },
    ]);
    const user = userEvent.setup();
    render(<App />);

    await screen.findByRole("heading", { name: "Log in" });
    await fillIn(user, "owner@example.com", "wrong-password");
    await user.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password");
    expect(screen.getByRole("heading", { name: "Log in" })).toBeInTheDocument();
  });

  it("creates an account and logs straight in", async () => {
    const calls = mockApi([
      NOT_LOGGED_IN,
      { path: "/teams", body: [] },
      { method: "POST", path: "/auth/register", status: 201, body: { id: 2, email: "new@example.com" } },
    ]);
    const user = userEvent.setup();
    render(<App />);

    // When the user switches to "Create an account" and fills it in
    await user.click(await screen.findByRole("button", { name: "Create an account" }));
    await fillIn(user, "new@example.com", "a-long-password");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    // Then the account is created and the (empty) workspace is shown
    expect(calls).toContainEqual({
      method: "POST",
      path: "/api/auth/register",
      body: { email: "new@example.com", password: "a-long-password" },
    });
    expect(await screen.findByText(/No teams yet/)).toBeInTheDocument();
  });

  it("goes back to the login page after logging out", async () => {
    const calls = mockApi([
      { path: "/auth/me", body: OWNER },
      TEAMS,
      { method: "POST", path: "/auth/logout", status: 204 },
    ]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Log out" }));

    expect(calls).toContainEqual({ method: "POST", path: "/api/auth/logout", body: undefined });
    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
  });

  it("goes back to the login page when the session runs out", async () => {
    // Given the user is logged in, but the server no longer accepts the session
    mockApi([
      { path: "/auth/me", body: OWNER },
      { path: "/teams", status: 401, body: { error: "Log in to continue" } },
    ]);

    render(<App />);

    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
  });
});
