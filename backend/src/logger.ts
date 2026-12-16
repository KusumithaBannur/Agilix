import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

// Structured logging: every line is one JSON object, so tools (and docker compose logs | grep)
// can filter by field. Log lines never contain request bodies, cookies or headers, because
// those can hold passwords and session tokens.

type Level = "info" | "warn" | "error";
type Fields = Record<string, unknown>;

/** Where log lines go. Tests replace write() to read or silence them. */
export const logOutput = {
  write(line: string) {
    process.stdout.write(`${line}\n`);
  },
};

// Remembers the current request's id while it is being handled, also across awaits, so any
// log line written during the request carries the same id without passing it around.
const requestContext = new AsyncLocalStorage<{ requestId: string }>();

/** The id of the request being handled, if any. Sent on to the optimizer. */
export function currentRequestId(): string | undefined {
  return requestContext.getStore()?.requestId;
}

// An Error turns into {} with JSON.stringify, so keep its useful parts.
function serialize(value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  return value;
}

function write(level: Level, msg: string, fields: Fields = {}) {
  const entry: Fields = {
    time: new Date().toISOString(),
    level,
    service: "backend",
    msg,
    requestId: currentRequestId(),
  };
  for (const [key, value] of Object.entries(fields)) {
    entry[key] = serialize(value);
  }
  logOutput.write(JSON.stringify(entry));
}

export const logger = {
  info: (msg: string, fields?: Fields) => write("info", msg, fields),
  warn: (msg: string, fields?: Fields) => write("warn", msg, fields),
  error: (msg: string, fields?: Fields) => write("error", msg, fields),
};

// A request id sent by the caller (e.g. a proxy) is reused, so one id follows the request
// through every service. Anything unusual is replaced, so log lines stay short and clean.
const REQUEST_ID = /^[\w-]{1,100}$/;

/**
 * Gives every request an id (also sent back in the X-Request-Id header) and logs one line when
 * it finishes: method, path, status, time taken and user. Query strings are left out.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const incoming = req.get("x-request-id");
  const requestId = incoming && REQUEST_ID.test(incoming) ? incoming : randomUUID();
  const start = process.hrtime.bigint();
  res.setHeader("X-Request-Id", requestId);

  res.on("finish", () => {
    const path = req.originalUrl.split("?")[0];
    // Health checks run every few seconds; only log them when something is wrong.
    if (path === "/api/health" && res.statusCode === 200) {
      return;
    }
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    requestContext.run({ requestId }, () => {
      write(res.statusCode >= 500 ? "error" : "info", "request", {
        method: req.method,
        path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
        userId: req.userId,
      });
    });
  });

  requestContext.run({ requestId }, next);
}
