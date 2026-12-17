//Types and calls for the Agilix backend. All paths start with /api: in development,
//Vite forwards them to the backend (see vite.config.ts).

export type User = {
  id: number;
  email: string;
};

export type Credentials = {
  email: string;
  password: string;
};

export type Team = {
    id: number;
    name: string;
    hoursPerPoint: number;
};

export type NewTeam = {
  name: string;
  hoursPerPoint: number;
};

export type Skill = {
  id: number;
  name: string;
};

/** Days a member is away, from startDate to endDate, both included ("YYYY-MM-DD"). */
export type Leave = {
  id: number;
  startDate: string;
  endDate: string;
};

export type LeaveInput = Omit<Leave, "id">;

export type Member = {
  id: number;
  teamId: number;
  name: string;
  weeklyHours: number;
  skills: Skill[];
  /** Sorted by start date. */
  leaves: Leave[];
};

/** What the member form sends, both when adding and when editing a member. */
export type MemberInput = {
  name: string;
  weeklyHours: number;
  skillIds: number[];
};

export type Task = {
  id: number;
  teamId: number;
  title: string;
  description: string | null;
  priority: number;
  deadline: string | null;
  storyPoints: number | null;
  requiredSkillId: number | null;
  /** Ids of the tasks this task must wait for. */
  dependsOn: number[];
};

/** What the task form sends, both when adding and when editing. null means "none". */
export type TaskInput = Omit<Task, "id" | "teamId">;

/** A story point suggestion from the model. "team": scaled to the team's own estimates;
 * "default": the team has fewer than 3 estimated tasks, so a typical scale was used. */
export type StoryPointSuggestion = {
  storyPoints: number;
  basis: "team" | "default";
};

export type Sprint = {
    id: number;
    teamId: number;
    name: string;
    startDate: string;
    endDate: string;
};

export type NewSprint = {
    name: string;
    startDate: string;
    endDate: string;
};

export type Assignment = {
    taskId: number;
    taskTitle: string;
    memberId: number;
    memberName: string|null; 
    hours: number;
};

export type MemberLoad = {
    memberId: number;
    memberName: string;
    plannedHours: number;
    /** Hours in the sprint, after the member's leave is taken off. */
    availableHours: number;
    /** Working days of the sprint the member is on leave. */
    leaveDays: number;
};

export type UnplannedTask = {
    taskId: number;
    taskTitle: string;
    reason: string;
    message: string;
};

export type SavedPlan = {
    sprintId: number;
    assignments: Assignment[];
    memberLoad: MemberLoad[];
};

export type PlanResult = SavedPlan & {
    status: "optimal"|"feasible";
    unplanned: UnplannedTask[];
};

export class ApiError extends Error {
    status: number;

    constructor(message: string, status: number){
        super(message);
        this.status = status;
    }
}

const SERVER_DOWN = "Cannot reach the server. Is the backend running?";

type ErrorBody = {
  error?: string;
  details?: { field: string; message: string }[];
};

// Turns the backend's error body into one readable sentence.
function messageFrom(body: ErrorBody | null): string | undefined {
  if (!body?.error) {
    return undefined;
  }
  if (body.details?.length) {
    return `${body.error}: ${body.details.map((d) => `${d.field} - ${d.message}`).join("; ")}`;
  }
  return body.error;
}

// Called when the server says the session is no longer valid (expired, or logged out
// in another tab), so the app can show the login page again.
let sessionExpired: () => void = () => {};

export function onSessionExpired(handler: () => void) {
  sessionExpired = handler;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    // The session cookie is sent automatically: the page and /api are the same origin.
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    throw new ApiError(SERVER_DOWN, 0);
  }

  const body = await res.json().catch(() => null);
  // A 401 from /auth/... is an answer to a login attempt, not a lost session.
  if (res.status === 401 && !path.startsWith("/auth/")) {
    sessionExpired();
  }
  if (!res.ok) {
    // No JSON body on a 5xx usually means the dev proxy could not reach the backend.
    const fallback = res.status >= 500 ? SERVER_DOWN : `Request failed (${res.status})`;
    throw new ApiError(messageFrom(body) ?? fallback, res.status);
  }
  return body as T;
}

export const api = {
  /** The logged-in user, or null if nobody is logged in. */
  me: () =>
    request<User>("/auth/me").catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        return null;
      }
      throw error;
    }),

  login: (credentials: Credentials) =>
    request<User>("/auth/login", { method: "POST", body: JSON.stringify(credentials) }),

  register: (credentials: Credentials) =>
    request<User>("/auth/register", { method: "POST", body: JSON.stringify(credentials) }),

  logout: () => request<null>("/auth/logout", { method: "POST" }),

  listTeams: () => request<Team[]>("/teams"),

  createTeam: (team: NewTeam) =>
    request<Team>("/teams", { method: "POST", body: JSON.stringify(team) }),

  listSkills: () => request<Skill[]>("/skills"),

  createSkill: (name: string) =>
    request<Skill>("/skills", { method: "POST", body: JSON.stringify({ name }) }),

  listMembers: (teamId: number) => request<Member[]>(`/teams/${teamId}/members`),

  createMember: (teamId: number, member: MemberInput) =>
    request<Member>(`/teams/${teamId}/members`, { method: "POST", body: JSON.stringify(member) }),

  updateMember: (teamId: number, memberId: number, member: MemberInput) =>
    request<Member>(`/teams/${teamId}/members/${memberId}`, {
      method: "PATCH",
      body: JSON.stringify(member),
    }),

  deleteMember: (teamId: number, memberId: number) =>
    request<null>(`/teams/${teamId}/members/${memberId}`, { method: "DELETE" }),

  addLeave: (teamId: number, memberId: number, leave: LeaveInput) =>
    request<Leave>(`/teams/${teamId}/members/${memberId}/leaves`, {
      method: "POST",
      body: JSON.stringify(leave),
    }),

  deleteLeave: (teamId: number, memberId: number, leaveId: number) =>
    request<null>(`/teams/${teamId}/members/${memberId}/leaves/${leaveId}`, { method: "DELETE" }),

  listTasks: (teamId: number) => request<Task[]>(`/teams/${teamId}/tasks`),

  createTask: (teamId: number, task: TaskInput) =>
    request<Task>(`/teams/${teamId}/tasks`, { method: "POST", body: JSON.stringify(task) }),

  updateTask: (teamId: number, taskId: number, task: TaskInput) =>
    request<Task>(`/teams/${teamId}/tasks/${taskId}`, { method: "PATCH", body: JSON.stringify(task) }),

  deleteTask: (teamId: number, taskId: number) =>
    request<null>(`/teams/${teamId}/tasks/${taskId}`, { method: "DELETE" }),

  estimateStoryPoints: (teamId: number, text: { title: string; description: string | null }) =>
    request<StoryPointSuggestion>(`/teams/${teamId}/tasks/estimate`, {
      method: "POST",
      body: JSON.stringify(text),
    }),

  listSprints: (teamId: number) => request<Sprint[]>(`/teams/${teamId}/sprints`),

  createSprint: (teamId: number, sprint: NewSprint) =>
    request<Sprint>(`/teams/${teamId}/sprints`, { method: "POST", body: JSON.stringify(sprint) }),

  getPlan: (teamId: number, sprintId: number) =>
    request<SavedPlan>(`/teams/${teamId}/sprints/${sprintId}/plan`),

  planSprint: (teamId: number, sprintId: number) =>
    request<PlanResult>(`/teams/${teamId}/sprints/${sprintId}/plan`, { method: "POST" }),
};

/** The message to show for any error. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong";
}