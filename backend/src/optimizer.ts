import { z } from "zod";
import { currentRequestId } from "./logger.js";

// What the Python optimizer expects (see optimizer/models.py).
export type OptimizerRequest = {
  hoursPerPoint: number;
  sprint: { startDate: string; endDate: string };
  members: { id: number; availableHours: number; skillIds: number[] }[];
  tasks: {
    id: number;
    priority: number;
    storyPoints: number | null;
    deadline: string | null;
    requiredSkillId: number | null;
    dependsOn: number[];
  }[];
  alreadyPlannedTaskIds: number[];
};

// The parts of the optimizer's answer the backend uses. The answer comes from another
// program, so it is checked like any other outside input before it is trusted.
const optimizerResponseSchema = z.object({
  status: z.enum(["optimal", "feasible"]),
  assignments: z.array(z.object({ taskId: z.number().int(), memberId: z.number().int() })),
  unplanned: z.array(
    z.object({ taskId: z.number().int(), reason: z.string(), message: z.string() }),
  ),
});

export type OptimizerResponse = z.infer<typeof optimizerResponseSchema>;

/** The optimizer could not be reached at all (not running, wrong address, too slow). */
export class OptimizerUnavailableError extends Error {}

/** The optimizer answered, but with an error or with something we cannot use. */
export class OptimizerFailedError extends Error {
  constructor(
    message: string,
    // The HTTP status the optimizer answered with, if the problem was an error status.
    readonly status?: number,
  ) {
    super(message);
  }
}

// The solver itself stops after 10 seconds; this leaves room for the network and start-up.
const TIMEOUT_MS = 30_000;

/** Sends a POST to the optimizer and checks the shape of its answer. */
async function postToOptimizer<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> {
  // Read on every call (not once at start-up), so tests can point it at a fake optimizer.
  const baseUrl = process.env.OPTIMIZER_URL ?? "http://localhost:8000";

  const requestId = currentRequestId();
  let res: globalThis.Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // The same request id, so the optimizer's log line can be matched with the backend's.
        ...(requestId && { "X-Request-Id": requestId }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new OptimizerUnavailableError(`Could not reach the optimizer at ${baseUrl}`, {
      cause: error,
    });
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new OptimizerFailedError(
      `Optimizer answered ${res.status} to ${path}: ${detail.slice(0, 500)}`,
      res.status,
    );
  }

  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    throw new OptimizerFailedError(`Optimizer returned an answer to ${path} in an unexpected shape`);
  }
  return parsed.data;
}

export function callOptimizer(request: OptimizerRequest): Promise<OptimizerResponse> {
  return postToOptimizer("/optimize", request, optimizerResponseSchema);
}

// What the optimizer's story point model expects and returns (see optimizer/models.py).
export type EstimateRequest = {
  title: string;
  description: string | null;
  teamStoryPoints: number[];
};

const estimateResponseSchema = z.object({
  storyPoints: z.number().int().positive(),
  basis: z.enum(["team", "default"]),
});

export type EstimateResponse = z.infer<typeof estimateResponseSchema>;

export function callEstimator(request: EstimateRequest): Promise<EstimateResponse> {
  return postToOptimizer("/estimate", request, estimateResponseSchema);
}
