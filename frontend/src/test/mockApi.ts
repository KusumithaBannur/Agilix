import { vi } from "vitest";

type Route = {
  method?: string;
  path: string;
  status?: number;
  // A value, or a function so a route can answer differently each time it is called.
  body?: unknown | (() => unknown);
};

type Call = { method: string; path: string; body?: unknown };

/**
 * Replaces fetch with a fake backend that answers from a list of routes.
 * Returns the list of requests the app made, so tests can check them.
 */
export function mockApi(routes: Route[]) {
  const calls: Call[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      calls.push({
        method,
        path: url,
        body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      });

      const route = routes.find((r) => (r.method ?? "GET") === method && `/api${r.path}` === url);
      if (!route) {
        return Response.json({ error: `No mock for ${method} ${url}` }, { status: 404 });
      }
      const status = route.status ?? 200;
      // Called even for a 204, so a route can change what later requests see.
      const body = typeof route.body === "function" ? route.body() : route.body;
      if (status === 204) {
        return new Response(null, { status }); // "No Content": a 204 cannot have a body
      }
      return Response.json(body ?? null, { status });
    }),
  );

  return calls;
}

/** Makes every request fail as if the server were not running. */
export function mockServerDown() {
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
}