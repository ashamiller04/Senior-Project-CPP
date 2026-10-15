import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { GradingLevel, RecordedAttempt } from "../supabase/functions/_shared/contracts.ts";
import { gradeMemoryMap } from "../supabase/functions/_shared/graders/memory-map.ts";
import { createHandler } from "../supabase/functions/game-api/handler.ts";
import { config, FakeStore, request, seed, solution, submission, USER_A, USER_B } from "./helpers.ts";

describe("PostgreSQL migrations, real row policies, and atomic submission RPCs", () => {
  let db: PGlite;
  const PREEXISTING = "33333333-3333-4333-8333-333333333333";

  before(async () => {
    db = new PGlite();
    // Stub Supabase Auth roles and tables in the isolated test database.
    await db.exec(`
      create role anon nologin; create role authenticated nologin;
      create role service_role nologin bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key, raw_user_meta_data jsonb default '{}'::jsonb);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      grant usage on schema auth to anon, authenticated, service_role;
      grant execute on function auth.uid() to anon, authenticated, service_role;
      insert into auth.users(id, raw_user_meta_data) values ('${PREEXISTING}', '{"display_name":"Existing student"}');
    `);
    await db.exec(readFileSync(new URL("../supabase/migrations/20261014000100_game_backend.sql", import.meta.url), "utf8"));
    await db.exec(seed);
    await db.query("insert into auth.users(id,raw_user_meta_data) values ($1,$2::jsonb),($3,$4::jsonb)", [
      USER_A, JSON.stringify({ display_name: "Student A", role: "admin" }), USER_B, JSON.stringify({ display_name: " " }),
    ]);
  });
  beforeEach(async () => { await db.exec("begin"); });
  afterEach(async () => { await db.exec("rollback"); });
  after(async () => { await db.close(); });

  async function asRole<T>(role: "anon" | "authenticated" | "service_role", userId: string | null, action: () => Promise<T>): Promise<T> {
    await db.exec("savepoint role_request");
    try {
      await db.exec(`set local role ${role}`);
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
      const result = await action();
      await db.exec("reset role; release savepoint role_request");
      return result;
    } catch (error) {
      await db.exec("rollback to savepoint role_request; reset role; release savepoint role_request");
      throw error;
    }
  }

  async function definition() {
    return asRole("service_role", null, async () => (await db.query<{ value: GradingLevel }>(
      "select public.get_grading_level('memory-map-01',1) as value",
    )).rows[0]!.value);
  }

  async function record(options: { user?: string; id?: string; hash?: string; revision?: string; score?: number; version?: number; game?: string } = {}): Promise<RecordedAttempt> {
    const revision = options.revision ?? (await definition()).revision;
    const score = options.score ?? 100;
    return asRole("service_role", null, async () => (await db.query<{ value: RecordedAttempt }>(
      "select public.record_attempt($1::uuid,$2::uuid,$3,$4,$5::integer,$6::uuid,$7,$8::jsonb,$9::jsonb) as value", [
        options.user ?? USER_A, options.id ?? crypto.randomUUID(), options.game ?? "memory-map", "memory-map-01", options.version ?? 1,
        revision, options.hash ?? "a".repeat(64), JSON.stringify(submission().answer),
        JSON.stringify({ correct: score === 100, score, feedback: { correctCount: score === 100 ? 6 : 0, totalCount: 6, cells: [] } }),
      ],
    )).rows[0]!.value);
  }

  test("migration backfills existing users; signup ignores role metadata and supplies a safe default name", async () => {
    const rows = (await db.query<{ id: string; display_name: string }>("select id,display_name from public.profiles order by id")).rows;
    assert.deepEqual(rows.map((row) => row.display_name), ["Student A", "Student", "Existing student"]);
    const columns = (await db.query<{ column_name: string }>("select column_name from information_schema.columns where table_schema='public' and table_name='profiles'")).rows;
    assert(!columns.some((column) => column.column_name === "role"));
  });

  test("anonymous catalog reads include planned games but exclude draft/retired levels", async () => {
    await db.exec("insert into public.levels(id,version,game_id,title,status,public_config) values ('draft-level',1,'memory-map','Draft','draft','{}'),('retired-level',1,'memory-map','Retired','retired','{}'),('planned-level',1,'game-2','Not ready','published','{}')");
    await asRole("anon", null, async () => {
      assert.equal((await db.query("select * from public.games")).rows.length, 3);
      const rows = (await db.query<{ id: string }>("select id from public.levels")).rows;
      assert.deepEqual(rows.map((row) => row.id), ["memory-map-01"]);
    });
  });

  test("solutions and grading/write RPCs are unavailable to anonymous and authenticated clients", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const sql of ["select * from private.level_solutions", "select public.get_grading_level('memory-map-01',1)",
        "select public.record_attempt(null,null,null,null,null,null,null,null,null)"]) {
        await assert.rejects(asRole(role, USER_A, () => db.query(sql)), /permission denied/);
      }
    }
    assert.equal((await definition()).solution !== null, true);
  });

  test("profile policies allow own-name edits but prevent cross-user reads and edits", async () => {
    await asRole("authenticated", USER_A, async () => {
      assert.deepEqual((await db.query<{ id: string }>("select id from public.profiles")).rows.map((row) => row.id), [USER_A]);
      assert.equal((await db.query("update public.profiles set display_name='Renamed' where id=$1 returning id", [USER_A])).rows.length, 1);
      assert.equal((await db.query("update public.profiles set display_name='Attacker' where id=$1 returning id", [USER_B])).rows.length, 0);
    });
    assert.equal((await db.query<{ display_name: string }>("select display_name from public.profiles where id=$1", [USER_B])).rows[0]!.display_name, "Student");
    await assert.rejects(asRole("authenticated", USER_A, () => db.query("update public.profiles set id=$1", [USER_B])), /permission denied/);
    await assert.rejects(asRole("anon", null, () => db.query("select * from public.profiles")), /permission denied/);
  });

  test("a successful submission persists one attempt and progress; retries do not increment counts", async () => {
    const id = crypto.randomUUID();
    const first = await record({ id, score: 50 });
    assert.equal(first.replayed, false); assert.equal(first.progress.best_score, 50);
    const replay = await record({ id, score: 50 });
    assert.equal(replay.replayed, true); assert.equal(replay.attempt.id, first.attempt.id);
    assert.equal(replay.progress.attempt_count, 1);
    await assert.rejects(record({ id, hash: "b".repeat(64) }), /IDEMPOTENCY_CONFLICT/);
    assert.equal((await db.query<{ count: number }>("select count(*)::integer as count from public.attempts")).rows[0]!.count, 1);
  });

  test("best score and completion survive subsequent weaker attempts", async () => {
    await record({ score: 50 });
    const solved = await record();
    const later = await record({ score: 0 });
    assert.equal(later.progress.completed, true); assert.equal(later.progress.best_score, 100);
    assert.equal(later.progress.last_score, 0); assert.equal(later.progress.attempt_count, 3);
    assert.equal(later.progress.first_completed_at, solved.progress.first_completed_at);
  });

  test("submission IDs and progress are scoped to users, and level revisions retain separate histories", async () => {
    const a = await record();
    const b = await record({ user: USER_B, id: a.attempt.submission_id, score: 0 });
    assert.notEqual(a.attempt.id, b.attempt.id);
    assert.equal(b.progress.completed, false);
    await db.exec("update public.levels set status='retired' where id='memory-map-01'; insert into public.levels(id,version,game_id,title,status,public_config) select id,2,game_id,title,'published',public_config from public.levels where id='memory-map-01' and version=1; insert into private.level_solutions select level_id,2,solution from private.level_solutions where level_id='memory-map-01' and level_version=1");
    const revision = (await db.query<{ revision: string }>("select revision from public.levels where id='memory-map-01' and version=2")).rows[0]!.revision;
    const newer = await record({ version: 2, revision, score: 0 });
    assert.equal(newer.progress.completed, false); assert.equal(newer.progress.attempt_count, 1);
    const old = (await db.query<{ completed: boolean }>("select completed from public.progress where user_id=$1 and level_version=1", [USER_A])).rows[0]!;
    assert.equal(old.completed, true);
  });

  test("students cannot forge results, read other users' rows, or update their own scores", async () => {
    const a = await record(); const b = await record({ user: USER_B });
    await asRole("authenticated", USER_A, async () => {
      assert.deepEqual((await db.query<{ id: string }>("select id from public.attempts")).rows.map((row) => row.id), [a.attempt.id]);
      assert.equal((await db.query("select * from public.attempts where id=$1", [b.attempt.id])).rows.length, 0);
      assert.equal((await db.query("select * from public.progress where user_id=$1", [USER_B])).rows.length, 0);
    });
    for (const sql of ["update public.progress set best_score=100", "delete from public.attempts", "insert into public.games(id,title) values ('fake-game','Fake')", "update public.attempts set score=100", "insert into public.progress default values"]) {
      await assert.rejects(asRole("authenticated", USER_A, () => db.query(sql)), /permission denied/);
    }
  });

  test("definition revisions reject stale grading, including changes to private answers", async () => {
    const old = (await definition()).revision;
    await db.exec("update private.level_solutions set solution=solution where level_id='memory-map-01'");
    assert.notEqual((await definition()).revision, old);
    await assert.rejects(record({ revision: old }), /LEVEL_CHANGED/);
    assert.equal((await db.query("select * from public.attempts")).rows.length, 0);
    const previous = (await definition()).revision;
    await db.exec("update public.games set grader_key='memory-map-v2' where id='memory-map'");
    assert.notEqual((await definition()).revision, previous);
    await assert.rejects(record({ revision: previous }), /LEVEL_CHANGED/);
    const beforeDelete = (await definition()).revision;
    await db.exec("delete from private.level_solutions where level_id='memory-map-01'");
    await assert.rejects(record({ revision: beforeDelete }), /LEVEL_CHANGED/);
  });

  test("retired levels reject new attempts while existing submissions remain replayable", async () => {
    const first = await record(); const revision = (await definition()).revision;
    await db.exec("update public.levels set status='retired' where id='memory-map-01'");
    await assert.rejects(record({ revision }), /LEVEL_NOT_AVAILABLE/);
    const replay = await record({ revision, id: first.attempt.submission_id });
    assert.equal(replay.replayed, true); assert.equal(replay.progress.attempt_count, 1);
  });

  test("invalid grades and foreign keys roll back without partial progress", async () => {
    await assert.rejects(record({ score: 101 }), /check constraint/);
    await assert.rejects(record({ user: crypto.randomUUID() }), /PROFILE_NOT_FOUND/);
    await assert.rejects(record({ game: "game-2" }), /LEVEL_NOT_AVAILABLE/);
    assert.equal((await db.query("select * from public.attempts")).rows.length, 0);
    assert.equal((await db.query("select * from public.progress")).rows.length, 0);
  });

  test("submission throttling counts unique attempts, and replay remains available at the cap", async () => {
    const first = await record();
    for (let i = 1; i < 30; i++) await record({ score: 0 });
    await assert.rejects(record(), /SUBMISSION_RATE_LIMIT/);
    const replay = await record({ id: first.attempt.submission_id });
    assert.equal(replay.progress.attempt_count, 30); assert.equal(replay.replayed, true);
  });

  test("deleting an account removes its profile, attempts, and progress", async () => {
    await record();
    await db.query("delete from auth.users where id=$1", [USER_A]);
    for (const table of ["profiles", "attempts", "progress"]) {
      assert.equal((await db.query(`select * from public.${table} where ${table === "profiles" ? "id" : "user_id"}=$1`, [USER_A])).rows.length, 0);
    }
  });

  test("the actual HTTP grader can persist and replay through the real SQL transaction", async () => {
    const fake = new FakeStore();
    const store = {
      listGames: fake.listGames.bind(fake), getGame: fake.getGame.bind(fake), listLevels: fake.listLevels.bind(fake), getLevel: fake.getLevel.bind(fake), authenticate: fake.authenticate.bind(fake),
      async findAttempt(userId: string, submissionId: string, _token: string) {
        return asRole("authenticated", userId, async () => (await db.query<RecordedAttempt["attempt"]>("select * from public.attempts where user_id=$1 and submission_id=$2", [userId, submissionId])).rows[0] ?? null);
      },
      async getProgress(userId: string, _token: string, _gameId?: string) {
        return asRole("authenticated", userId, async () => (await db.query<RecordedAttempt["progress"]>("select * from public.progress where user_id=$1", [userId])).rows);
      },
      async getGradingLevel(_id: string, _version: number) { return { ...fake.gradingLevel!, ...await definition() }; },
      async recordAttempt(input: Parameters<FakeStore["recordAttempt"]>[0]) {
        return asRole("service_role", null, async () => (await db.query<{ value: RecordedAttempt }>(
          "select public.record_attempt($1::uuid,$2::uuid,$3,$4,$5::integer,$6::uuid,$7,$8::jsonb,$9::jsonb) as value", [
            input.userId, input.submission.submissionId, input.submission.gameId, input.submission.levelId,
            input.submission.levelVersion, input.revision, input.requestHash, JSON.stringify(input.submission.answer), JSON.stringify(input.result),
          ],
        )).rows[0]!.value);
      },
    };
    const handler = createHandler({ store, allowedOrigins: ["http://localhost:5173"] });
    const response = await handler(request("/submissions", submission(), "user-a"));
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.score, gradeMemoryMap(config, solution, submission().answer).score);
    assert.equal(body.progress.completed, true);
    const replay = await handler(request("/submissions", submission(), "user-a"));
    assert.equal(replay.status, 200); assert.equal((await replay.json()).attemptId, body.attemptId);
    const other = await handler(request("/progress", undefined, "user-b"));
    assert.deepEqual((await other.json()).progress, []);
  });
});
