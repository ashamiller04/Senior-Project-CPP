// Dev-only PGlite database and BackendStore. Never imported by the Edge Function.
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { BackendStore, Game, GradingLevel, InstructorLevel, Leaderboard, Progress, PublicLevel, RecordedAttempt, StoredAttempt, UserRole } from "../supabase/functions/_shared/contracts.ts";
import { databaseFailure } from "../supabase/functions/_shared/supabase-store.ts";

export const DEMO_TOKEN = "demo-student";
export const DEMO_USER_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const DEMO_INSTRUCTOR_TOKEN = "demo-instructor";
export const DEMO_INSTRUCTOR_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const SUPABASE_DIR = new URL("../supabase/", import.meta.url);

// Minimal stand-in for Supabase Auth roles, auth.users, and auth.uid(); disposable databases only.
export const AUTH_STUB_SQL = `
  create role anon nologin; create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`;

export function migrations(): { name: string; sql: string }[] {
  const dir = new URL("migrations/", SUPABASE_DIR);
  return readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()
    .map((name) => ({ name, sql: readFileSync(new URL(name, dir), "utf8") }));
}

// Seeds follow config.toml so local Supabase and this server load the same content.
export function seedFiles(): { name: string; sql: string }[] {
  const config = readFileSync(new URL("config.toml", SUPABASE_DIR), "utf8");
  const paths = /^sql_paths\s*=\s*\[([^\]]*)\]/m.exec(config)?.[1];
  if (!paths) throw new Error("config.toml has no [db.seed] sql_paths.");
  return [...paths.matchAll(/"([^"]+)"/g)].map((match) => {
    const name = match[1]!.replace(/^\.\//, "");
    return { name, sql: readFileSync(new URL(name, SUPABASE_DIR), "utf8") };
  });
}

export async function openLocalDatabase(dataDir?: string): Promise<PGlite> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const db = dataDir ? new PGlite(dataDir) : new PGlite();
  await db.exec("set timezone to 'UTC'"); // Matches hosted Supabase timestamps.
  const hasAuth = (await db.query<{ present: boolean }>("select to_regnamespace('auth') is not null as present")).rows[0]!.present;
  if (!hasAuth) await db.exec(AUTH_STUB_SQL);
  // Tracks migrations so a persisted data directory picks up new files on restart.
  await db.exec("create schema if not exists local_dev; create table if not exists local_dev.applied_migrations(name text primary key)");
  const applied = new Set((await db.query<{ name: string }>("select name from local_dev.applied_migrations")).rows.map((row) => row.name));
  for (const migration of migrations()) {
    if (applied.has(migration.name)) continue;
    await db.exec(migration.sql);
    await db.query("insert into local_dev.applied_migrations(name) values ($1)", [migration.name]);
  }
  for (const seed of seedFiles()) await db.exec(seed.sql);
  await db.query("insert into auth.users(id, raw_user_meta_data) values ($1, $2::jsonb) on conflict (id) do nothing",
    [DEMO_USER_ID, JSON.stringify({ display_name: "Demo student" })]);
  await db.query("insert into auth.users(id, raw_user_meta_data) values ($1, $2::jsonb) on conflict (id) do nothing",
    [DEMO_INSTRUCTOR_ID, JSON.stringify({ display_name: "Demo instructor" })]);
  await db.query("update public.profiles set role = 'instructor' where id = $1", [DEMO_INSTRUCTOR_ID]);
  return db;
}

type Role = "anon" | "authenticated" | "service_role";

const PROGRESS_JSON = `jsonb_build_object('level_id', level_id, 'level_version', level_version, 'game_id', game_id,
  'completed', completed, 'best_score', best_score, 'last_score', last_score, 'attempt_count', attempt_count,
  'first_completed_at', first_completed_at, 'updated_at', updated_at)`;
const ATTEMPT_JSON = `jsonb_build_object('id', id, 'submission_id', submission_id, 'game_id', game_id, 'level_id', level_id,
  'level_version', level_version, 'request_hash', request_hash, 'result', result, 'created_at', created_at)`;
const GAME_FIELDS = "id, title, description, status, grader_key, sort_order";
const LEVEL_FIELDS = "id, version, game_id, title, sort_order, public_config";

// Mirrors supabase-store.ts: the same roles, row policies, and RPCs, with PGlite in place of PostgREST.
export function createPgliteStore(db: PGlite): BackendStore {
  async function as<T>(role: Role, userId: string | null, action: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`);
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
        return action(tx);
      });
    } catch (error) {
      databaseFailure(error instanceof Error ? error : { message: String(error) });
      throw error;
    }
  }
  const values = async <T>(tx: Transaction, sql: string, params: unknown[]) =>
    (await tx.query<{ value: T }>(sql, params)).rows.map((row) => row.value);

  return {
    listGames: () => as("anon", null, async (tx) => (await tx.query<Game>(`select ${GAME_FIELDS} from public.games order by sort_order, id`)).rows),
    getGame: (id) => as("anon", null, async (tx) => (await tx.query<Game>(`select ${GAME_FIELDS} from public.games where id = $1`, [id])).rows[0] ?? null),
    listLevels: (gameId) => as("anon", null, async (tx) => (await tx.query<PublicLevel>(
      `select ${LEVEL_FIELDS} from public.levels where game_id = $1 and status = 'published' order by sort_order, id`, [gameId])).rows),
    getLevel: (id, version) => as("anon", null, async (tx) => (await tx.query<PublicLevel>(
      `select ${LEVEL_FIELDS} from public.levels where id = $1 and status = 'published' and ($2::integer is null or version = $2::integer)`,
      [id, version ?? null])).rows[0] ?? null),
    // Two fixed demo tokens are accepted; this is not Supabase Auth.
    async authenticate(token) { return token === DEMO_TOKEN ? { id: DEMO_USER_ID } : token === DEMO_INSTRUCTOR_TOKEN ? { id: DEMO_INSTRUCTOR_ID } : null; },
    findAttempt: (userId, submissionId) => as("authenticated", userId, async (tx) => (await values<StoredAttempt>(tx,
      `select ${ATTEMPT_JSON} as value from public.attempts where user_id = $1 and submission_id = $2`, [userId, submissionId]))[0] ?? null),
    getProgress: (userId, _token, gameId) => as("authenticated", userId, (tx) => values<Progress>(tx,
      `select ${PROGRESS_JSON} as value from public.progress where user_id = $1 and ($2::text is null or game_id = $2::text)
       order by level_id, level_version`, [userId, gameId ?? null])),
    getGradingLevel: (id, version) => as("service_role", null, async (tx) =>
      (await values<GradingLevel | null>(tx, "select public.get_grading_level($1, $2) as value", [id, version]))[0] ?? null),
    recordAttempt: (input) => as("service_role", null, async (tx) => (await values<RecordedAttempt>(tx,
      "select public.record_attempt($1::uuid,$2::uuid,$3,$4,$5::integer,$6::uuid,$7,$8::jsonb,$9::jsonb) as value", [
        input.userId, input.submission.submissionId, input.submission.gameId, input.submission.levelId,
        input.submission.levelVersion, input.revision, input.requestHash, JSON.stringify(input.submission.answer), JSON.stringify(input.result),
      ]))[0]!),
    getRole: (userId) => as("service_role", null, async (tx) => (await tx.query<{ role: UserRole }>("select role from public.profiles where id = $1", [userId])).rows[0]?.role ?? null),
    listInstructorLevels: (userId) => as("service_role", null, async (tx) => (await values<InstructorLevel[]>(tx, "select public.list_instructor_levels($1::uuid) as value", [userId]))[0]!),
    saveLevelDraft: (input) => as("service_role", null, async (tx) => (await values<InstructorLevel>(tx,
      "select public.save_level_draft($1::uuid,$2,$3::boolean,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb) as value", [
        input.userId, input.levelId, input.create, input.gameId, input.title, JSON.stringify(input.publicConfig), JSON.stringify(input.solution), JSON.stringify(input.authoring),
      ]))[0]!),
    publishLevel: (userId, levelId) => as("service_role", null, async (tx) => (await values<InstructorLevel>(tx, "select public.publish_level($1::uuid,$2) as value", [userId, levelId]))[0]!),
    retireLevel: (userId, levelId) => as("service_role", null, async (tx) => (await values<InstructorLevel>(tx, "select public.retire_level($1::uuid,$2) as value", [userId, levelId]))[0]!),
    getLeaderboard: (userId) => as("service_role", null, async (tx) => (await values<Leaderboard>(tx, "select public.get_leaderboard($1::uuid) as value", [userId]))[0]!),
  };
}
