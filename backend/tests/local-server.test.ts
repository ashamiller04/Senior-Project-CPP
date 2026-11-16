import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_ANON_KEY, LOCAL_ORIGINS, startLocalServer, type LocalServer } from "../dev/local-server.ts";
import { DEMO_TOKEN } from "../dev/local-store.ts";
import { guidedLevels, seededStepWithError } from "./helpers.ts";

// Moves are derived from the generated seed so lesson edits do not break the smoke test.
const sample = seededStepWithError();
const lifetime = sample.level;
const finalIndex = lifetime.solution.steps.length - 1;
let server: LocalServer;
before(async () => { server = await startLocalServer({ port: 0 }); });
after(async () => { await server.close(); });

function call(path: string, options: { body?: unknown; token?: string; origin?: string; method?: string } = {}) {
  return fetch(`${server.url}/functions/v1/game-api${path}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: { apikey: DEMO_ANON_KEY, ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.origin ? { Origin: options.origin } : {}),
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}
const move = (stepIndex: number, choice: string, target: string, submissionId: string = crypto.randomUUID()) => ({
  submissionId, gameId: "memory-map", levelId: lifetime.id, levelVersion: lifetime.version, answer: { stepIndex, choice, target },
});

test("the dev server serves health and the seeded catalog without credentials", async () => {
  assert.deepEqual(await (await fetch(`${server.url}/health`)).json(), { status: "ok", apiVersion: 1 });
  const levels = (await (await call("/games/memory-map/levels")).json()).levels as { id: string; public_config: Record<string, unknown> }[];
  assert.deepEqual(levels.map((level) => level.id), ["memory-map-01", ...guidedLevels.map((level) => level.id)]);
  const text = JSON.stringify(levels);
  assert(!text.includes('"solution"') && !text.includes('"choices"') && !text.includes('"errors"'));
});

test("guided moves are graded and persisted through the real SQL RPC; progress reflects the furthest step", async () => {
  const origin = LOCAL_ORIGINS[0]!;
  const wrongMove = move(sample.stepIndex, sample.wrongChoice, sample.step.target);
  const wrong = await call("/submissions", { body: wrongMove, token: DEMO_TOKEN, origin });
  assert.equal(wrong.status, 201); assert.equal(wrong.headers.get("access-control-allow-origin"), origin);
  const wrongBody = await wrong.json();
  assert.equal(wrongBody.feedback.status, "wrong_choice"); assert.equal(wrongBody.score, 0);
  assert.equal(wrongBody.feedback.message, sample.wrongMessage);
  assert.match(wrongBody.createdAt, /(Z|\+00:00)$/);

  const step = sample.step;
  const right = await (await call("/submissions", { body: move(sample.stepIndex, step.choice, step.target), token: DEMO_TOKEN })).json();
  assert.equal(right.correct, true); assert.equal(right.score, sample.score);
  assert.equal(right.progress.completed, sample.stepIndex === finalIndex);

  const replay = await call("/submissions", { body: wrongMove, token: DEMO_TOKEN });
  assert.equal(replay.status, 200); assert.equal((await replay.json()).replayed, true);
  assert.equal((await call("/submissions", { body: { ...move(5, "x", "stack"), submissionId: wrongMove.submissionId }, token: DEMO_TOKEN })).status, 409);

  const last = lifetime.solution.steps[finalIndex]!;
  const done = await (await call("/submissions", { body: move(finalIndex, last.choice, last.target), token: DEMO_TOKEN })).json();
  assert.equal(done.score, 100); assert.equal(done.progress.completed, true);

  const progress = (await (await call("/progress?gameId=memory-map", { token: DEMO_TOKEN })).json()).progress;
  assert.deepEqual(progress.map((row: Record<string, unknown>) => [row.levelId, row.bestScore, row.attemptCount, row.completed]), [[lifetime.id, 100, 3, true]]);
});

test("the dev server only accepts the demo token and the configured local origins", async () => {
  assert.equal((await call("/progress")).status, 401);
  assert.equal((await call("/progress", { token: "someone-else" })).status, 401);
  assert.equal((await call("/health", { origin: "http://evil.example" })).status, 403);
  const preflight = await call("/submissions", { method: "OPTIONS", origin: LOCAL_ORIGINS[1]! });
  assert.equal(preflight.status, 204); assert.equal(preflight.headers.get("access-control-allow-origin"), LOCAL_ORIGINS[1]);
  assert.equal((await call("/submissions", { body: move(0, "x", "stack"), token: DEMO_TOKEN, method: "PUT" })).status, 405);
});

test("the leaderboard needs a token and lists the demo student after a completion", async () => {
  assert.equal((await call("/leaderboard")).status, 401);
  const board = await (await call("/leaderboard", { token: DEMO_TOKEN })).json();
  assert.deepEqual(Object.keys(board).sort(), ["entries", "games", "you"]);
  assert.ok(board.games.some((game: { id: string }) => game.id === "memory-map"));
  assert.equal(board.you?.isYou, true);
  assert.ok(board.you.total >= 1);
});

test("a persisted data directory survives restart and re-applies seeds without duplicating migrations", async () => {
  const dir = mkdtempSync(join(tmpdir(), "local-api-"));
  try {
    const first = await startLocalServer({ port: 0, dataDir: dir });
    const step = lifetime.solution.steps[0]!;
    const body = JSON.stringify(move(0, step.choice, step.target));
    const headers = { Authorization: `Bearer ${DEMO_TOKEN}`, "Content-Type": "application/json" };
    assert.equal((await fetch(`${first.url}/submissions`, { method: "POST", headers, body })).status, 201);
    await first.close();
    const second = await startLocalServer({ port: 0, dataDir: dir });
    const rows = (await (await fetch(`${second.url}/progress`, { headers })).json()).progress;
    await second.close();
    assert.equal(rows.length, 1); assert.equal(rows[0].attemptCount, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dev:local refuses to start with NODE_ENV=production", () => {
  const entry = fileURLToPath(new URL("../dev/local-server.ts", import.meta.url));
  const run = spawnSync(process.execPath, ["--experimental-strip-types", entry], {
    encoding: "utf8", env: { ...process.env, NODE_ENV: "production", LOCAL_API_PORT: "0" }, timeout: 30_000,
  });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /refuses to run with NODE_ENV=production/);
});
