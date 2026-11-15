import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../supabase/functions/game-api/handler.ts";
import { ApiError } from "../supabase/functions/_shared/errors.ts";
import { createGraderRegistry } from "../supabase/functions/_shared/registry.ts";
import { FakeStore, guidedFixture, level, request, submission, USER_A, USER_B } from "./helpers.ts";

function setup() {
  const store = new FakeStore(), logs: unknown[] = [];
  return { store, logs, handler: createHandler({ store, allowedOrigins: ["http://localhost:5173"], logError: (entry) => logs.push(entry) }) };
}

test("public catalog exposes the live game and clearly disabled future scaffolds", async () => {
  const { store, handler } = setup();
  const response = await handler(request("/games"));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).games.map((g: { submissionSupported: boolean }) => g.submissionSupported), [true, true, false]);
  assert.equal(store.authTokens.length, 0);
  assert.equal((await handler(request("/games/memory-map/levels"))).status, 200);
  assert.deepEqual(await (await handler(request("/games/game-3/levels"))).json(), { levels: [] });
  assert.equal((await handler(request("/games/unknown-game/levels"))).status, 404);
});

test("level responses contain public configuration and not server grading data", async () => {
  const { handler } = setup();
  const response = await handler(request("/levels/memory-map-01?version=1"));
  const text = await response.text();
  assert.equal(response.status, 200); assert(text.includes("memoryWindows"));
  assert(!text.includes('"solution"')); assert(!text.includes('"expected"')); assert(!text.includes('"revision"'));
  assert.equal((await handler(request("/levels/memory-map-01"))).status, 200);
  assert.equal((await handler(request("/levels/memory-map-01?version=2"))).status, 404);
  assert.equal((await handler(request("/levels/missing-level"))).status, 404);
});

test("query parameters are strict and versions are bounded integers", async () => {
  const { handler } = setup();
  for (const path of ["/games?extra=1", "/health?extra=1", "/games/memory-map/levels?extra=1",
    "/levels/memory-map-01?version=0", "/levels/memory-map-01?version=1.5", "/levels/memory-map-01?version=2147483648",
    "/levels/memory-map-01?version=1&version=1", "/levels/memory-map-01?extra=1",
  ]) assert.equal((await handler(request(path))).status, 400, path);
  for (const path of ["/progress?userId=someone-else", "/progress?gameId=bad/path", "/progress?gameId=memory-map&gameId=game-2"]) {
    assert.equal((await handler(request(path, undefined, "user-a"))).status, 400, path);
  }
  assert.equal((await handler(request("/submissions?extra=1", submission(), "user-a"))).status, 400);
});

test("allowed CORS preflights work, blocked origins receive no allowance, and wildcard configuration fails", async () => {
  const { handler, store } = setup();
  const allowed = await handler(new Request("http://localhost/game-api/submissions", { method: "OPTIONS", headers: { Origin: "http://localhost:5173" } }));
  assert.equal(allowed.status, 204); assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173");
  assert.equal(allowed.headers.get("Vary"), "Origin"); assert.equal(store.authTokens.length, 0);
  const blocked = await handler(request("/games", undefined, undefined, "https://untrusted.example"));
  assert.equal(blocked.status, 403); assert.equal(blocked.headers.has("Access-Control-Allow-Origin"), false);
  assert.equal((await handler(request("/games", undefined, undefined, "http://localhost:5173"))).status, 200);
  for (const origins of [[], ["*"], ["not a URL"], ["https://example.org/path"], ["file:///tmp/example"]]) {
    assert.throws(() => createHandler({ store, allowedOrigins: origins }));
  }
});

test("gateway and local paths work; unsupported routes and methods are explicit", async () => {
  const { handler } = setup();
  for (const path of ["http://localhost/game-api/health", "http://localhost/functions/v1/game-api/health/", "http://localhost/health"]) {
    const response = await handler(new Request(path));
    assert.equal(response.status, 200); assert.equal((await response.json()).apiVersion, 1);
  }
  assert.equal((await handler(request("/"))).status, 404);
  assert.equal((await handler(request("/unknown"))).status, 404);
  const unsupported = await handler(new Request("http://localhost/game-api/games", { method: "DELETE" }));
  assert.equal(unsupported.status, 405); assert.equal(unsupported.headers.get("Allow"), "GET, POST, OPTIONS");
});

test("protected requests require a verified user token; API keys and claimed user IDs are insufficient", async () => {
  const { handler, store } = setup();
  for (const token of [undefined, "expired", "project-publishable-key"]) {
    assert.equal((await handler(request("/progress", undefined, token))).status, 401);
    assert.equal((await handler(request("/submissions", submission(), token))).status, 401);
  }
  const malformed = new Request("http://localhost/game-api/progress", { headers: { authorization: "Basic user-a", apikey: "project-key" } });
  assert.equal((await handler(malformed)).status, 401);
  assert.equal((await handler(request("/submissions", { ...submission(), userId: USER_B }, "user-a"))).status, 400);
  assert.equal(store.writes, 0);
});

test("submissions are server graded and internal persistence fields stay out of responses", async () => {
  const { handler, store } = setup();
  const response = await handler(request("/submissions", submission(), "user-a"));
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.score, 100); assert.equal(body.correct, true); assert.equal(body.progress.completed, true);
  assert.equal(body.progress.attemptCount, 1); assert.equal(body.replayed, false);
  assert.equal(body.request_hash, undefined); assert.equal(body.user_id, undefined);
  assert.equal(store.writes, 1);
  const read = await handler(request("/progress?gameId=memory-map", undefined, "user-a"));
  assert.equal((await read.json()).progress[0].bestScore, 100);
  assert(store.progressUsers.every((id) => id === USER_A));
  assert.deepEqual((await (await handler(request("/progress", undefined, "user-b"))).json()).progress, []);
});

test("partial answers produce recorded feedback; extra fields and invalid cells never write", async () => {
  const { handler, store } = setup();
  const partial = await handler(request("/submissions", submission({ answer: { placements: [{ slotId: "ptr", value: "5" }] } }), "user-a"));
  assert.equal(partial.status, 201); const body = await partial.json();
  assert.equal(body.score, 0); assert.equal(body.feedback.cells[1].status, "wrong_type");
  for (const answer of [{ placements: [{ slotId: "nonexistent", value: "5" }] }, { placements: [], correct: true }]) {
    assert.equal((await handler(request("/submissions", submission({ submissionId: crypto.randomUUID(), answer }), "user-a"))).status, 422);
  }
  assert.equal((await handler(request("/submissions", { ...submission(), score: 100 }, "user-a"))).status, 400);
  assert.equal(store.writes, 1);
});

test("identical retries return the original attempt, including after retirement; changed payloads conflict", async () => {
  const { handler, store } = setup();
  const first = await (await handler(request("/submissions", submission(), "user-a"))).json();
  store.gradingLevel = null; store.games[0]!.status = "planned";
  const retry = await handler(request("/submissions", submission(), "user-a"));
  assert.equal(retry.status, 200); const replay = await retry.json();
  assert.equal(replay.attemptId, first.attemptId); assert.equal(replay.replayed, true); assert.equal(store.writes, 1);
  const changed = await handler(request("/submissions", submission({ answer: { placements: [] } }), "user-a"));
  assert.equal(changed.status, 409); assert.equal((await changed.json()).error.code, "IDEMPOTENCY_CONFLICT");
  store.progress.clear();
  assert.equal((await handler(request("/submissions", submission(), "user-a"))).status, 503);
});

test("planned/unconfigured games and mismatched levels are never graded as completed", async () => {
  const { handler, store } = setup();
  assert.equal((await handler(request("/submissions", submission({ gameId: "game-3" }), "user-a"))).status, 409);
  assert.equal((await handler(request("/submissions", submission({ gameId: "missing-game" }), "user-a"))).status, 404);
  assert.equal((await handler(request("/submissions", submission({ levelVersion: 2 }), "user-a"))).status, 404);
  store.games[0]!.grader_key = "unregistered";
  assert.equal((await handler(request("/submissions", submission(), "user-a"))).status, 409);
  store.games[0]!.grader_key = "memory-map"; store.gradingLevel!.game_id = "treasure-map";
  assert.equal((await handler(request("/submissions", submission(), "user-a"))).status, 400);
  assert.equal(store.writes, 0);
});

test("a registered future adapter can be enabled independently of memory-map mechanics", async () => {
  const store = new FakeStore();
  store.games[2] = { ...store.games[2]!, status: "active", grader_key: "future-game" };
  store.gradingLevel = { ...level, id: "future-level", game_id: "game-3", grader_key: "future-game" };
  const handler = createHandler({ store, allowedOrigins: ["http://localhost:5173"], graders: createGraderRegistry([
    { key: "future-game", grade: () => ({ correct: false, score: 0, feedback: { kind: "future-example", message: "Game-defined feedback without memory cells." } }) },
  ]) });
  const response = await handler(request("/submissions", submission({ gameId: "game-3", levelId: "future-level", answer: { choice: "future-format" } }), "user-a"));
  assert.equal(response.status, 201); const body = await response.json();
  assert.equal(body.score, 0); assert.equal(body.feedback.kind, "future-example"); assert.equal(body.feedback.cells, undefined);
});

test("a database-detected concurrent replay is returned as 200 rather than a new creation", async () => {
  const store = new FakeStore(), write = store.recordAttempt.bind(store);
  store.recordAttempt = async (input) => ({ ...await write(input), replayed: true });
  const handler = createHandler({ store, allowedOrigins: ["http://localhost:5173"] });
  assert.equal((await handler(request("/submissions", submission(), "user-a"))).status, 200);
});

test("errors are sanitized and correlatable; throttle failures include retry information", async () => {
  const { handler, store, logs } = setup();
  store.failure = new Error("internal database password: should-never-leak");
  const failed = await handler(request("/games"));
  const body = await failed.json();
  assert.equal(failed.status, 500); assert.equal(body.error.code, "INTERNAL_ERROR");
  assert.equal(failed.headers.get("X-Request-Id"), body.error.requestId);
  assert(!JSON.stringify(body).includes("should-never-leak")); assert(!JSON.stringify(logs).includes("password"));
  store.failure = new ApiError(429, "SUBMISSION_RATE_LIMIT", "Wait.");
  const limited = await handler(request("/submissions", submission(), "user-a"));
  assert.equal(limited.status, 429); assert.equal(limited.headers.get("Retry-After"), "60");
  const noLogger = createHandler({ store, allowedOrigins: ["http://localhost:5173"] });
  store.failure = new Error("failure"); assert.equal((await noLogger(request("/games"))).status, 500);
});

test("a level-specific grader key grades guided moves inside the memory-map game", async () => {
  const { handler, store } = setup();
  store.gradingLevel = { ...level, id: "guided-fixture", version: 2, grader_key: "guided-step", public_config: guidedFixture.config, solution: guidedFixture.solution };
  const move = (answer: Record<string, unknown>, submissionId = crypto.randomUUID()) =>
    handler(request("/submissions", submission({ submissionId, levelId: "guided-fixture", levelVersion: 2, answer }), "user-a"));
  const response = await move({ stepIndex: 1, choice: "new int[7]", target: "heap" });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.correct, false); assert.equal(body.score, 0);
  assert.deepEqual(body.feedback, { kind: "guided-step", stepIndex: 1, stepCount: 3, status: "wrong_choice", message: "Brackets allocate an array." });
  assert(!JSON.stringify(body).includes("errors") && !JSON.stringify(body).includes("targetError"));
  const right = await (await move({ stepIndex: 1, choice: "new int(7)", target: "heap" })).json();
  assert.equal(right.correct, true); assert.equal(right.score, 67); assert.equal(right.feedback.status, "correct");
  assert.equal((await move({ stepIndex: 1, choice: "new int(7)", target: "heap", extra: 1 })).status, 422);
  assert.equal((await move({ stepIndex: 3, choice: "delete p", target: "heap:0" })).status, 422);
  store.gradingLevel.grader_key = "unregistered";
  const writes = store.writes;
  assert.equal((await move({ stepIndex: 0, choice: "x", target: "stack" })).status, 409);
  assert.equal(store.writes, writes);
});
