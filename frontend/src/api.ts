//Types and calls for the Agilix backend. All paths start with /api: in development,
//Vite forwards them to the backend (see vite.config.ts).

export type Team = {
    id: number;
    name: string;
    hoursPerPoint: number;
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
    availableHours: number;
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

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    throw new ApiError(SERVER_DOWN, 0);
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // No JSON body on a 5xx usually means the dev proxy could not reach the backend.
    const fallback = res.status >= 500 ? SERVER_DOWN : `Request failed (${res.status})`;
    throw new ApiError(messageFrom(body) ?? fallback, res.status);
  }
  return body as T;
}

export const api = {
  listTeams: () => request<Team[]>("/teams"),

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