import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

type Reply = { status: number; body: unknown };
type Handler = (request: any) => Reply | Promise<Reply>;

/**
 * A tiny stand-in for the Python optimizer, so the backend tests do not need Python.
 * It records every request it gets and answers with whatever the test chose.
 */
export async function startFakeOptimizer() {
  const requests: any[] = [];
  const paths: string[] = [];
  const requestIds: string[] = [];
  let handler: Handler = () => ({ status: 500, body: { detail: "No answer set in this test" } });

  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) {
      raw += chunk;
    }
    const request = JSON.parse(raw);
    requests.push(request);
    paths.push(req.url ?? "");
    requestIds.push(String(req.headers["x-request-id"] ?? ""));

    const reply = await handler(request);
    res.writeHead(reply.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });

  // Port 0 asks the operating system for any free port.
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    paths,
    requestIds,
    answerWith(next: Handler) {
      handler = next;
    },
    reset() {
      requests.length = 0;
      paths.length = 0;
      requestIds.length = 0;
      handler = () => ({ status: 500, body: { detail: "No answer set in this test" } });
    },
    close() {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** A successful optimizer answer. */
export function plan(
  assignments: { taskId: number; memberId: number }[],
  unplanned: { taskId: number; reason: string; message: string }[] = [],
): Reply {
  return { status: 200, body: { status: "optimal", assignments, unplanned, memberLoad: [] } };
}

/** An address where nothing is listening. */
export async function unusedUrl() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}