import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { submission } from "../helpers.ts";

// Creates disposable Auth users; requires localhost and an explicit opt-in.
const url = process.env.API_URL ?? process.env.SUPABASE_URL ?? "";
const anon = process.env.ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? "";
const secret = process.env.SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const users: { id: string; token: string; client: SupabaseClient }[] = [];
let admin: SupabaseClient;

async function call(path: string, body?: unknown, token?: string) {
  return fetch(url + "/functions/v1/game-api" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { apikey: anon, Origin: "http://localhost:5173", ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
}

before(async () => {
  assert.equal(process.env.RUN_LOCAL_SUPABASE_TESTS, "1", "Explicitly opt in with RUN_LOCAL_SUPABASE_TESTS=1.");
  const parsed = new URL(url);
  assert(["http://127.0.0.1:54321", "http://localhost:54321"].includes(parsed.origin) && parsed.pathname === "/", "Live tests only run against the default local Supabase URL.");
  assert(anon && secret, "Export local Supabase status variables before running live tests.");
  admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  let ready = false;
  for (let i = 0; i < 30; i++) {
    try { if ((await call("/health")).ok) { ready = true; break; } } catch { /* Local function startup can take a moment. */ }
    await delay(1000);
  }
  assert(ready, "The local game-api function did not become ready.");
  for (const label of ["A", "B"]) {
    const email = `backend-test-${crypto.randomUUID()}@example.invalid`, password = crypto.randomUUID() + "!A9";
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: `Backend test ${label}` } });
    assert.equal(error, null); assert(data.user);
    const entry = { id: data.user.id, token: "", client: createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } }) };
    users.push(entry); // Track before login so failed setup still cleans up.
    const login = await entry.client.auth.signInWithPassword({ email, password });
    assert.equal(login.error, null); assert(login.data.session);
    entry.token = login.data.session.access_token;
  }
});

after(async () => {
  for (const user of users) {
    const result = await admin.auth.admin.deleteUser(user.id);
    assert.equal(result.error, null, "Disposable test account cleanup failed.");
  }
});

test("full Supabase Auth, PostgREST/RLS, Deno function, and database transaction flow", async (t) => {
  const [a, b] = users; assert(a && b);
  const payload = submission();
  let attemptId = "";
  await t.test("public catalog and level data are available without a user session", async () => {
    const games = await (await call("/games")).json();
    assert.deepEqual(games.games.map((g: { id: string; submissionSupported: boolean }) => [g.id, g.submissionSupported]),
      [["memory-map", true], ["treasure-map", true], ["memory-leaks", true]]);
    const level = await (await call("/levels/memory-map-01")).json();
    assert(level.level.public_config.slots.length === 6); assert.equal(level.level.solution, undefined);
    assert.equal((await call("/progress")).status, 401);
  });
  await t.test("real user token records a correct answer and reloadable progress", async () => {
    const response = await call("/submissions", payload, a.token);
    assert.equal(response.status, 201); const body = await response.json();
    assert.equal(body.score, 100); assert.equal(body.progress.completed, true); attemptId = body.attemptId;
    const progress = await (await call("/progress", undefined, a.token)).json();
    assert.equal(progress.progress[0].attemptCount, 1);
  });
  await t.test("retries, conflicting payloads, and invalid game rules are handled", async () => {
    const retry = await call("/submissions", payload, a.token);
    assert.equal(retry.status, 200); assert.equal((await retry.json()).attemptId, attemptId);
    assert.equal((await call("/submissions", { ...payload, answer: { placements: [] } }, a.token)).status, 409);
    // The old game-2 placeholder is removed by seed-treasure.sql.
    assert.equal((await call("/submissions", submission({ submissionId: crypto.randomUUID(), gameId: "game-2" }), a.token)).status, 404);
    assert.equal((await call("/submissions", submission({ submissionId: crypto.randomUUID(), answer: { placements: [{ slotId: "unknown", value: "5" }] } }), a.token)).status, 422);
  });
  await t.test("direct database/API access cannot bypass ownership or forge scores", async () => {
    assert.deepEqual((await (await call("/progress", undefined, b.token)).json()).progress, []);
    const other = await b.client.from("attempts").select("id").eq("id", attemptId);
    assert.equal(other.error, null); assert.deepEqual(other.data, []);
    assert((await a.client.from("progress").update({ best_score: 0 }).eq("user_id", a.id)).error);
    assert((await a.client.rpc("get_grading_level", { p_level_id: "memory-map-01", p_version: 1 })).error);
  });
  await t.test("concurrent identical requests persist only one additional attempt", async () => {
    const concurrent = submission({ submissionId: crypto.randomUUID() });
    const responses = await Promise.all(Array.from({ length: 5 }, () => call("/submissions", concurrent, a.token)));
    assert(responses.every((r) => r.status === 200 || r.status === 201));
    const bodies = await Promise.all(responses.map((r) => r.json()));
    assert.equal(new Set(bodies.map((body) => body.attemptId)).size, 1);
    const progress = await (await call("/progress", undefined, a.token)).json();
    assert.equal(progress.progress[0].attemptCount, 2);
  });
});
