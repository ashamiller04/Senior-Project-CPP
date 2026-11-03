import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseStore } from "../supabase/functions/_shared/supabase-store.ts";
import { ApiError } from "../supabase/functions/_shared/errors.ts";
import { gradeMemoryMap } from "../supabase/functions/_shared/graders/memory-map.ts";
import { config, games, level, solution, submission, USER_A, REVISION } from "./helpers.ts";

const settings = { url: "https://example.supabase.co", publishableKey: "public-test-key", secretKey: "server-test-key" };
function transport(respond: (request: Request) => { body: unknown; status?: number }) {
  const requests: Request[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const req = new Request(input, init); requests.push(req);
    const { body, status = 200 } = respond(req);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  return { requests, fetch: fetcher };
}

test("catalog queries use the public key, restrict published versions, and never select solutions", async () => {
  const mock = transport((req) => {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/games")) return { body: url.searchParams.has("id") ? games[0] : games };
    return { body: url.searchParams.has("id") ? level : [level] };
  });
  const store = createSupabaseStore({ ...settings, fetch: mock.fetch });
  assert.equal((await store.listGames()).length, 3);
  assert.equal((await store.getGame("memory-map"))!.id, "memory-map");
  assert.equal((await store.listLevels("memory-map")).length, 1);
  assert.equal((await store.getLevel(level.id, 1))!.version, 1);
  await store.getLevel(level.id);
  for (const req of mock.requests) {
    assert.equal(req.headers.get("apikey"), settings.publishableKey);
    assert(!new URL(req.url).searchParams.get("select")!.includes("solution"));
    if (req.url.includes("/levels")) assert.equal(new URL(req.url).searchParams.get("status"), "eq.published");
  }
  assert.equal(new URL(mock.requests[3]!.url).searchParams.get("version"), "eq.1");
  assert.equal(new URL(mock.requests[4]!.url).searchParams.has("version"), false);
  const empty = createSupabaseStore({ ...settings, fetch: transport(() => ({ body: null })).fetch });
  assert.equal(await empty.getGame("unknown-game"), null); assert.equal(await empty.getLevel("unknown-level"), null);
});

test("progress and previous-attempt queries carry the user JWT and an explicit owner filter", async () => {
  const mock = transport((req) => ({ body: req.url.includes("/attempts") ? null : [] }));
  const store = createSupabaseStore({ ...settings, fetch: mock.fetch });
  assert.equal(await store.findAttempt(USER_A, submission().submissionId, "user-token"), null);
  assert.deepEqual(await store.getProgress(USER_A, "user-token", "memory-map"), []);
  await store.getProgress(USER_A, "user-token");
  for (const req of mock.requests) {
    assert.equal(req.headers.get("authorization"), "Bearer user-token");
    assert.equal(req.headers.get("apikey"), settings.publishableKey);
    assert.equal(new URL(req.url).searchParams.get("user_id"), "eq." + USER_A);
  }
  assert.equal(new URL(mock.requests[1]!.url).searchParams.get("game_id"), "eq.memory-map");
  assert.equal(new URL(mock.requests[2]!.url).searchParams.has("game_id"), false);
});

test("private solution reads and atomic writes use server credentials and explicit RPC arguments", async () => {
  const mock = transport((req) => ({ body: req.url.includes("get_grading_level") ? level : { attempt: {}, progress: {}, replayed: false } }));
  const store = createSupabaseStore({ ...settings, fetch: mock.fetch });
  assert.equal((await store.getGradingLevel(level.id, 1))!.revision, REVISION);
  const input = { userId: USER_A, submission: submission(), requestHash: "a".repeat(64), revision: REVISION,
    result: gradeMemoryMap(config, solution, submission().answer) };
  assert.equal((await store.recordAttempt(input)).replayed, false);
  for (const req of mock.requests) assert.equal(req.headers.get("apikey"), settings.secretKey);
  assert.deepEqual(await mock.requests[0]!.json(), { p_level_id: level.id, p_version: 1 });
  const args = await mock.requests[1]!.json();
  assert.equal(args.p_user_id, USER_A); assert.equal(args.p_revision, REVISION);
  assert.equal(args.p_result.score, 100); assert.deepEqual(args.p_answer, submission().answer);
});

test("sessions are validated through Auth getUser instead of trusting decoded claims", async () => {
  const mock = transport((req) => ({ body: req.headers.get("Authorization") === "Bearer valid-user-token" ? { id: USER_A } : { msg: "Invalid JWT", code: "bad_jwt" }, status: req.headers.get("Authorization") === "Bearer valid-user-token" ? 200 : 401 }));
  const store = createSupabaseStore({ ...settings, fetch: mock.fetch });
  assert.deepEqual(await store.authenticate("valid-user-token"), { id: USER_A });
  assert.equal(await store.authenticate("forged-token"), null);
  assert(mock.requests.every((req) => new URL(req.url).pathname === "/auth/v1/user"));
  const unavailable = createSupabaseStore({ ...settings, fetch: transport(() => ({ body: { msg: "Unavailable" }, status: 501 })).fetch });
  await assert.rejects(unavailable.authenticate("valid-user-token"), (e: unknown) => e instanceof ApiError && e.status === 503);
});

test("database failures are mapped to safe API errors without disclosing SQL or credentials", async () => {
  for (const [message, status, code] of [
    ["IDEMPOTENCY_CONFLICT", 409, "IDEMPOTENCY_CONFLICT"], ["LEVEL_CHANGED", 409, "LEVEL_CHANGED"],
    ["LEVEL_NOT_AVAILABLE", 409, "LEVEL_NOT_AVAILABLE"], ["SUBMISSION_RATE_LIMIT", 429, "SUBMISSION_RATE_LIMIT"],
    ["PROFILE_NOT_FOUND", 401, "ACCOUNT_NOT_AVAILABLE"], ["SQL secret failure", 503, "DATABASE_UNAVAILABLE"],
  ] as const) {
    const store = createSupabaseStore({ ...settings, fetch: transport(() => ({ body: { message, code: "P0001" }, status: 400 })).fetch });
    await assert.rejects(store.listGames(), (e: unknown) => e instanceof ApiError && e.status === status && e.code === code && !e.message.includes("SQL secret"));
  }
  const missingMessage = createSupabaseStore({ ...settings, fetch: transport(() => ({ body: { code: "P0001" }, status: 400 })).fetch });
  await assert.rejects(missingMessage.listGames(), ApiError);
});

test("server settings are required, and native fetch can be used without making an implicit network request", () => {
  assert.throws(() => createSupabaseStore({ ...settings, secretKey: "" }));
  assert.throws(() => createSupabaseStore({ ...settings, publishableKey: "" }));
  assert.throws(() => createSupabaseStore({ ...settings, url: "" }));
  assert.equal(typeof createSupabaseStore(settings).recordAttempt, "function");
});
