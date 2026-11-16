import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { createSupabaseStore } from "../supabase/functions/_shared/supabase-store.ts";
import { createHandler } from "../supabase/functions/game-api/handler.ts";
import { AUTH_STUB_SQL, createPgliteStore, migrations } from "../dev/local-store.ts";
import { FakeStore, request } from "./helpers.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ANN, BOB, CAT, DAN, EVE, INSTR, ADMIN] = [1, 2, 3, 4, 5, 6, 7].map(id) as [string, string, string, string, string, string, string];
const T = (minute: number) => `2026-11-01T10:${String(minute).padStart(2, "0")}:00Z`;

describe("leaderboard ranking in the real database", () => {
  let db: PGlite;
  const names: Record<string, string> = { [ANN]: "Ann", [BOB]: "Bob", [CAT]: "Cat", [DAN]: "Dan", [EVE]: "Eve", [INSTR]: "Prof", [ADMIN]: "Root" };
  const board = async (userId: string, limit?: number) => (await db.query<{ v: any }>("select public.get_leaderboard($1::uuid, $2::integer) as v", [userId, limit ?? 50])).rows[0]!.v;
  const complete = (user: string, game: string, level: string, version: number, at: string) => db.query(
    "insert into public.progress(user_id,game_id,level_id,level_version,completed,best_score,last_score,attempt_count,first_completed_at) values ($1,$2,$3,$4,true,100,100,1,$5)",
    [user, game, level, version, at]);

  before(async () => {
    db = new PGlite();
    await db.exec(AUTH_STUB_SQL);
    for (const migration of migrations()) await db.exec(migration.sql);
    await db.exec(`
      insert into public.games(id,title,status,grader_key,sort_order) values
        ('alpha','Alpha','active','alpha',2), ('beta','Beta','active','beta',1), ('soon','Soon','planned',null,3);`);
    for (const [level, game] of [["a-1", "alpha"], ["a-2", "alpha"], ["a-3", "alpha"], ["b-1", "beta"]]) {
      await db.query("insert into public.levels(id,version,game_id,title,status,public_config) values ($1,1,$2,'t','published','{}')", [level, game]);
    }
    for (const user of [ANN, BOB, CAT, DAN, EVE, INSTR, ADMIN]) await db.query("insert into auth.users(id,raw_user_meta_data) values ($1,$2::jsonb)", [user, JSON.stringify({ display_name: names[user] })]);
    await db.query("update public.profiles set role='instructor' where id=$1", [INSTR]);
    await db.query("update public.profiles set role='admin' where id=$1", [ADMIN]);
    // Ann and Bob both have 3 levels; Bob reached it earlier. Cat and Dan tie with 1 level at the same time.
    await complete(ANN, "alpha", "a-1", 1, T(5)); await complete(ANN, "alpha", "a-2", 1, T(6)); await complete(ANN, "beta", "b-1", 1, T(30));
    await complete(BOB, "alpha", "a-1", 1, T(5)); await complete(BOB, "alpha", "a-2", 1, T(6)); await complete(BOB, "beta", "b-1", 1, T(20));
    await complete(CAT, "alpha", "a-3", 1, T(40)); await complete(DAN, "alpha", "a-3", 1, T(40));
    await complete(INSTR, "alpha", "a-1", 1, T(1)); await complete(ADMIN, "alpha", "a-1", 1, T(1));
    await db.query("insert into public.progress(user_id,game_id,level_id,level_version,completed,best_score,last_score,attempt_count) values ($1,'alpha','a-1',1,false,50,50,1)", [EVE]);
  });
  after(async () => { await db.close(); });

  test("ranks students only, earliest total first, with exact ties sharing a rank", async () => {
    const result = await board(ANN);
    assert.deepEqual(result.entries.map((e: any) => [e.name, e.rank, e.total]), [["Bob", 1, 3], ["Ann", 2, 3], ["Cat", 3, 1], ["Dan", 3, 1]]);
    assert.deepEqual(result.entries[0].byGame, { alpha: 2, beta: 1 });
    assert.deepEqual(result.entries.map((e: any) => e.isYou), [false, true, false, false]);
    assert.deepEqual(result.you, result.entries[1]);
  });
  test("lists active games in sort order and leaks no user ids", async () => {
    const result = await board(ANN);
    assert.deepEqual(result.games, [{ id: "beta", title: "Beta" }, { id: "alpha", title: "Alpha" }]);
    assert.ok(!JSON.stringify(result).includes("00000000-0000-4000"));
    assert.deepEqual(Object.keys(result.entries[0]).sort(), ["byGame", "isYou", "name", "rank", "total"]);
  });
  test("instructors, admins, and students without a completion get no row", async () => {
    assert.equal((await board(INSTR)).you, null);
    assert.equal((await board(ADMIN)).you, null);
    assert.equal((await board(EVE)).you, null);
    assert.ok(!(await board(EVE)).entries.some((e: any) => e.isYou));
  });
  test("the caller's row is returned even outside the limit, and the limit is clamped", async () => {
    const result = await board(DAN, 1);
    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].name, "Bob");
    assert.deepEqual([result.you.name, result.you.rank, result.you.isYou], ["Dan", 3, true]);
    assert.equal((await board(DAN, 0)).entries.length, 1);
    assert.equal((await board(DAN, -5)).entries.length, 1);
    assert.equal((await board(DAN, 1000)).entries.length, 4);
    assert.equal((await db.query<{ v: any }>("select public.get_leaderboard($1::uuid, null) as v", [DAN])).rows[0]!.v.entries.length, 4);
  });
  test("retired levels drop out, new versions count once, and new published levels count", async () => {
    await db.query("insert into public.levels(id,version,game_id,title,status,public_config) values ('a-1',2,'alpha','t','draft','{}')");
    await complete(ANN, "alpha", "a-1", 2, T(50));
    assert.equal((await board(ANN)).you.total, 3, "two versions of one level count once");
    await db.exec("update public.levels set status='retired' where id='a-2'");
    const afterRetire = await board(ANN);
    assert.equal(afterRetire.you.total, 2);
    assert.equal(afterRetire.entries[0].name, "Bob");
    await db.query("insert into public.levels(id,version,game_id,title,status,public_config) values ('a-new',1,'alpha','t','published','{}')");
    await complete(BOB, "alpha", "a-new", 1, T(55));
    assert.equal((await board(BOB)).you.total, 3);
    await db.exec("update public.games set status='planned' where id='beta'");
    const withoutBeta = await board(BOB);
    assert.deepEqual(withoutBeta.games, [{ id: "alpha", title: "Alpha" }]);
    assert.deepEqual(withoutBeta.you.byGame, { alpha: 2 });
  });
  test("an empty ranking returns empty lists", async () => {
    await db.exec("delete from public.progress");
    assert.deepEqual((await board(ANN)).entries, []);
  });
  test("only the service role can call the function", async () => {
    await assert.rejects(db.transaction(async (tx) => { await tx.exec("set local role authenticated"); await tx.query("select public.get_leaderboard($1::uuid)", [ANN]); }), /permission denied/);
    const viaStore = await createPgliteStore(db).getLeaderboard(ANN);
    assert.deepEqual(viaStore.entries, []);
  });
});

describe("GET /leaderboard", () => {
  const handler = (store = new FakeStore()) => createHandler({ store, allowedOrigins: ["http://localhost:5173"] });
  test("requires a signed-in user", async () => {
    assert.equal((await handler()(request("/leaderboard"))).status, 401);
    assert.equal((await handler()(request("/leaderboard", undefined, "nobody"))).status, 401);
  });
  test("returns games, entries, and you for any role", async () => {
    const store = new FakeStore();
    store.leaderboard = { games: [{ id: "memory-map", title: "Memory Mapper" }], entries: [{ rank: 1, name: "Ann", total: 2, byGame: { "memory-map": 2 }, isYou: true }], you: null };
    for (const role of ["student", "instructor", "admin"] as const) {
      store.role = role;
      const response = await handler(store)(request("/leaderboard", undefined, "user-a"));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), store.leaderboard);
    }
  });
  test("rejects query parameters", async () => {
    assert.equal((await handler()(request("/leaderboard?limit=5", undefined, "user-a"))).status, 400);
  });
});

test("the Supabase store calls the get_leaderboard RPC with the caller's id", async () => {
  let call: { url: string; body: any } | undefined;
  const store = createSupabaseStore({ url: "http://supabase.test", publishableKey: "public", secretKey: "secret", fetch: (async (input: any, init?: any) => {
    call = { url: String(input), body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ games: [], entries: [], you: null }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch });
  assert.deepEqual((await store.getLeaderboard("u")).entries, []);
  assert.ok(call!.url.endsWith("/rpc/get_leaderboard"));
  assert.deepEqual(call!.body, { p_user_id: "u" });
});
