// Dev-only demo API: the real game-api handler over PGlite, without Docker or Supabase.
// Not part of the Edge Function bundle and refuses to run with NODE_ENV=production.
import { createServer, type IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createHandler } from "../supabase/functions/game-api/handler.ts";
import { createPgliteStore, DEMO_INSTRUCTOR_TOKEN, DEMO_TOKEN, openLocalDatabase } from "./local-store.ts";

export const DEFAULT_PORT = 54329;
export const LOCAL_ORIGINS = ["http://127.0.0.1:4173", "http://localhost:4173"];
// Any apikey header is accepted; this value is documented for clients that require one.
export const DEMO_ANON_KEY = "demo-anon-key";
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "host"]);

export interface LocalServer { url: string; port: number; close(): Promise<void> }

function toRequest(message: IncomingMessage, origin: string): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) {
    if (HOP_BY_HOP.has(name) || value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  const method = message.method ?? "GET";
  const body = method === "GET" || method === "HEAD" || method === "OPTIONS" ? {} : { body: Readable.toWeb(message) as ReadableStream, duplex: "half" };
  return new Request(new URL(message.url ?? "/", origin), { method, headers, ...body } as RequestInit);
}

export async function startLocalServer(options: { port?: number; dataDir?: string } = {}): Promise<LocalServer> {
  if (process.env.NODE_ENV === "production") throw new Error("dev:local is a local demo server and refuses to run with NODE_ENV=production.");
  const db = await openLocalDatabase(options.dataDir);
  const handler = createHandler({
    store: createPgliteStore(db), allowedOrigins: LOCAL_ORIGINS,
    logError: (error) => console.error(JSON.stringify(error)),
  });
  let origin = "";
  const server = createServer((message, response) => {
    void (async () => {
      try {
        const result = await handler(toRequest(message, origin));
        response.writeHead(result.status, Object.fromEntries(result.headers));
        response.end(Buffer.from(await result.arrayBuffer()));
      } catch {
        response.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        response.end(JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "The request could not be completed." } }));
      }
    })();
  });
  // Loopback only: the demo token is a fixed, public value.
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? DEFAULT_PORT, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : DEFAULT_PORT;
  origin = `http://127.0.0.1:${port}`;
  return {
    url: origin, port,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const rawPort = process.env.LOCAL_API_PORT;
  const port = rawPort === undefined ? DEFAULT_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error("LOCAL_API_PORT must be a port number.");
  const dataDir = process.env.LOCAL_API_PERSIST === "1" ? fileURLToPath(new URL("../.local/pglite", import.meta.url)) : undefined;
  const server = await startLocalServer({ port, ...(dataDir ? { dataDir } : {}) });
  console.log([
    "Memory Mapper local demo API (development only; not Supabase Auth)",
    `  Base URL:  ${server.url}/functions/v1/game-api  (also served at ${server.url}/)`,
    `  Bearer:    ${DEMO_TOKEN} (student), ${DEMO_INSTRUCTOR_TOKEN} (instructor)`,
    `  apikey:    any value, e.g. ${DEMO_ANON_KEY}`,
    `  Origins:   ${LOCAL_ORIGINS.join(", ")}`,
    `  Database:  ${dataDir ?? "in-memory PGlite (reset on restart; LOCAL_API_PERSIST=1 keeps backend/.local/pglite)"}`,
  ].join("\n"));
  const stop = () => { void server.close().then(() => process.exit(0)); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
