import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { buildStoredLevel, newLevelId, parseLevelDefinition, type GuidedLevelDefinition } from "../supabase/functions/_shared/level-content.ts";
import { databaseFailure, createSupabaseStore } from "../supabase/functions/_shared/supabase-store.ts";
import { createHandler } from "../supabase/functions/game-api/handler.ts";
import { DEMO_ANON_KEY, startLocalServer, type LocalServer } from "../dev/local-server.ts";
import { AUTH_STUB_SQL, createPgliteStore, DEMO_INSTRUCTOR_ID, DEMO_INSTRUCTOR_TOKEN, DEMO_TOKEN, migrations } from "../dev/local-store.ts";
import { ApiError } from "../supabase/functions/_shared/errors.ts";
import { FakeStore, request } from "./helpers.ts";

const step = (overrides: Record<string, unknown> = {}) => ({
  line: 2, prompt: "Update memory for the highlighted line.", choices: ["x = 5", "x = 6"], target: "frame:main", when: { step: 1 },
  hint: "Read the line.", explanation: "x holds 5.", errors: { 1: "Work out the line again." }, targetError: "New variables go in the frame.", ...overrides,
});
const lesson = (overrides: Record<string, unknown> = {}) => ({
  id: "ignored", title: "ignored", navTitle: "ignored", objective: "", source: "int main() {\n  int x = 5;\n  return 0;\n}",
  steps: [step(), step({ line: 3, choices: ["Remove main() from stack", "Keep main() on stack"], when: { step: 5 } })],
  transfer: "Why?", answer: "Because.", engine: "lobster-vis@1.0.34", generated: true, ...overrides,
});
const guided = (value: unknown) => parseLevelDefinition(value) as GuidedLevelDefinition;
const body = (overrides: Record<string, unknown> = {}) => ({ gameId: "memory-map", title: "Pointer swap", objective: "Swap values", lesson: lesson(), authoring: { hidden: {}, edits: {} }, ...overrides });

describe("instructor level API over the real database", () => {
  let server: LocalServer;
  before(async () => { server = await startLocalServer({ port: 0 }); });
  after(async () => { await server.close(); });

  async function call(path: string, token?: string, payload?: unknown) {
    const response = await fetch(`${server.url}/functions/v1/game-api${path}`, {
      method: payload === undefined ? "GET" : "POST",
      headers: { apikey: DEMO_ANON_KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(payload === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    return { status: response.status, data: await response.json() as any };
  }
  const catalog = async () => (await call("/games/memory-map/levels")).data.levels as { id: string; version: number; public_config: any }[];

  test("reports each account's role", async () => {
    assert.equal((await call("/me", DEMO_TOKEN)).data.role, "student");
    assert.equal((await call("/me", DEMO_INSTRUCTOR_TOKEN)).data.role, "instructor");
    assert.equal((await call("/me")).status, 401);
  });

  test("a student cannot read or write instructor routes", async () => {
    assert.equal((await call("/instructor/levels", DEMO_TOKEN)).status, 403);
    assert.equal((await call("/instructor/levels", DEMO_TOKEN, body())).status, 403);
    assert.equal((await call("/instructor/levels")).status, 401);
    assert.equal((await call("/instructor/levels/guided-frames/publish", DEMO_TOKEN, {})).status, 403);
  });

  test("draft, publish, grade, revise, and retire one level", async () => {
    const created = await call("/instructor/levels", DEMO_INSTRUCTOR_TOKEN, body());
    assert.equal(created.status, 201);
    const { id } = created.data.level;
    assert.match(id, /^guided-pointer-swap-[0-9a-f]{8}$/);
    assert.equal(created.data.level.status, "draft");
    assert.equal(created.data.level.lesson.title, "Pointer swap", "The API's title wins over the lesson's");
    assert.ok(!(await catalog()).some((level) => level.id === id), "Drafts are not public");

    const published = await call(`/instructor/levels/${id}/publish`, DEMO_INSTRUCTOR_TOKEN, {});
    assert.equal(published.data.level.status, "published");
    const live = (await catalog()).find((level) => level.id === id)!;
    assert.equal(live.public_config.lesson.source, lesson().source);
    assert.equal(live.public_config.lesson.id, id.replace(/^guided-/, ""));

    const grade = (choice: string, stepIndex = 0, version = 1) => call("/submissions", DEMO_TOKEN, {
      submissionId: crypto.randomUUID(), gameId: "memory-map", levelId: id, levelVersion: version, answer: { stepIndex, choice, target: stepIndex ? "frame:main" : "frame:main" },
    });
    const wrong = await grade("x = 6");
    assert.equal(wrong.data.feedback.status, "wrong_choice");
    assert.equal(wrong.data.feedback.message, "Work out the line again.");
    assert.equal((await grade("x = 5")).data.score, 50);
    const finished = await grade("Remove main() from stack", 1);
    assert.equal(finished.data.progress.completed, true);

    // Editing a live level starts version 2; students keep playing version 1 until it is published.
    const revised = await call(`/instructor/levels/${id}/draft`, DEMO_INSTRUCTOR_TOKEN, body({ title: "Pointer swap 2" }));
    assert.equal(revised.status, 200);
    assert.equal(revised.data.level.version, 2);
    assert.equal(revised.data.level.publishedVersion, 1);
    assert.equal((await catalog()).find((level) => level.id === id)!.version, 1);
    const again = await call(`/instructor/levels/${id}/draft`, DEMO_INSTRUCTOR_TOKEN, body({ title: "Pointer swap 3" }));
    assert.equal(again.data.level.version, 2, "Saving a draft again does not add versions");

    await call(`/instructor/levels/${id}/publish`, DEMO_INSTRUCTOR_TOKEN, {});
    const current = (await catalog()).filter((level) => level.id === id);
    assert.deepEqual(current.map((level) => level.version), [2]);
    assert.equal(current[0]!.public_config.lesson.title, "Pointer swap 3");
    assert.equal((await grade("x = 5")).status, 404, "The retired version no longer grades");
    const progress = (await call("/progress?gameId=memory-map", DEMO_TOKEN)).data.progress;
    assert.ok(progress.some((row: any) => row.levelId === id && row.levelVersion === 1 && row.completed), "Past progress is kept");

    const listed = (await call("/instructor/levels", DEMO_INSTRUCTOR_TOKEN)).data.levels;
    assert.equal(listed.filter((level: any) => level.id === id).length, 1, "One row per level");
    assert.deepEqual(listed.find((level: any) => level.id === id).authoring, { hidden: {}, edits: {} });

    const retired = await call(`/instructor/levels/${id}/retire`, DEMO_INSTRUCTOR_TOKEN, {});
    assert.equal(retired.data.level.status, "retired");
    assert.ok(!(await catalog()).some((level) => level.id === id));
  });

  test("built-in levels cannot be edited, published, or retired by an instructor", async () => {
    for (const action of ["publish", "retire"]) assert.equal((await call(`/instructor/levels/guided-frames/${action}`, DEMO_INSTRUCTOR_TOKEN, {})).status, 404);
    assert.equal((await call("/instructor/levels/guided-frames/draft", DEMO_INSTRUCTOR_TOKEN, body())).status, 404);
    assert.equal((await call("/instructor/levels/guided-missing/publish", DEMO_INSTRUCTOR_TOKEN, {})).status, 404);
  });

  test("invalid levels are refused with a usable message", async () => {
    const result = await call("/instructor/levels", DEMO_INSTRUCTOR_TOKEN, body({ title: " " }));
    assert.equal(result.status, 422);
    assert.match(result.data.error.message, /title/i);
    assert.equal((await call("/instructor/levels", DEMO_INSTRUCTOR_TOKEN, body({ gameId: "game-4" }))).status, 404, "Unknown games take no levels");
    assert.equal((await call("/instructor/levels", DEMO_INSTRUCTOR_TOKEN, body({ gameId: "treasure-map" }))).status, 404, "Point the Way to Treasure takes no instructor levels");
  });
});

describe("database rules, independent of the API", () => {
  let db: PGlite;
  const OTHER = "99999999-9999-4999-8999-999999999999";
  before(async () => {
    db = new PGlite();
    await db.exec(AUTH_STUB_SQL);
    for (const migration of migrations()) await db.exec(migration.sql);
    await db.exec("insert into public.games(id,title,status,grader_key) values ('memory-map','Memory','active','memory-map')");
    await db.query("insert into auth.users(id) values ($1),($2)", [DEMO_INSTRUCTOR_ID, OTHER]);
    await db.query("update public.profiles set role='instructor' where id in ($1,$2)", [DEMO_INSTRUCTOR_ID, OTHER]);
  });
  after(async () => { await db.close(); });
  const asRole = async <T>(role: string, userId: string | null, action: (tx: any) => Promise<T>) => db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [userId ?? ""]);
    return action(tx);
  });
  const save = (userId: string, levelId: string, create: boolean) => createPgliteStore(db).saveLevelDraft({
    userId, levelId, create, gameId: "memory-map", title: "T", publicConfig: { kind: "guided-step", lessonId: levelId.replace("guided-", ""), title: "T", stepCount: 1 }, solution: { steps: [] }, authoring: { hidden: {} },
  });

  test("a user cannot grant themselves a role", async () => {
    await assert.rejects(asRole("authenticated", OTHER, (tx) => tx.query("update public.profiles set role='admin' where id=$1", [OTHER])), /permission denied/);
  });
  test("clients cannot call the level functions or write levels directly", async () => {
    await assert.rejects(asRole("authenticated", OTHER, (tx) => tx.query("select public.publish_level($1,'guided-x')", [OTHER])), /permission denied/);
    await assert.rejects(asRole("authenticated", OTHER, (tx) => tx.query("insert into public.levels(id,version,game_id,title,public_config) values ('guided-x',1,'memory-map','x','{}')")), /permission denied/);
  });
  test("authorship and editor state are not readable by clients", async () => {
    await assert.rejects(asRole("anon", null, (tx) => tx.query("select created_by from public.levels")), /permission denied/);
    await assert.rejects(asRole("authenticated", OTHER, (tx) => tx.query("select authoring from public.levels")), /permission denied/);
  });
  test("one instructor cannot change another's level", async () => {
    await save(DEMO_INSTRUCTOR_ID, "guided-mine", true);
    const store = createPgliteStore(db);
    await assert.rejects(save(OTHER, "guided-mine", false), (error: ApiError) => error.status === 404);
    await assert.rejects(store.publishLevel(OTHER, "guided-mine"), (error: ApiError) => error.status === 404);
    await assert.rejects(store.retireLevel(OTHER, "guided-mine"), (error: ApiError) => error.status === 404);
    await assert.rejects(save(OTHER, "guided-mine", true), (error: ApiError) => error.code === "LEVEL_ID_TAKEN");
    assert.deepEqual(await store.listInstructorLevels(OTHER), []);
    assert.equal((await store.listInstructorLevels(DEMO_INSTRUCTOR_ID)).length, 1);
  });
  test("the role is checked in the database, not only the API", async () => {
    await db.query("update public.profiles set role='student' where id=$1", [OTHER]);
    await assert.rejects(save(OTHER, "guided-theirs", true), (error: ApiError) => error.status === 403);
    await assert.rejects(createPgliteStore(db).listInstructorLevels(OTHER), (error: ApiError) => error.status === 403);
    await db.query("update public.profiles set role='instructor' where id=$1", [OTHER]);
  });
  test("an account's level count is limited", async () => {
    await db.query("insert into public.levels(id,version,game_id,title,public_config,created_by) select 'guided-bulk-'||n,1,'memory-map','x','{}',$1 from generate_series(1,200) n", [OTHER]);
    await assert.rejects(save(OTHER, "guided-one-too-many", true), (error: ApiError) => error.code === "LEVEL_LIMIT");
  });
});

describe("level content checks", () => {
  const refused = (overrides: Record<string, unknown>, pattern: RegExp) => assert.throws(() => guided(body(overrides)), (error: ApiError) => error.status === 422 && pattern.test(error.message));
  test("accepts a generated level and drops fields the server sets", () => {
    const parsed = guided(body());
    assert.equal(parsed.title, "Pointer swap");
    assert.equal((parsed.lesson as any).id, undefined);
    assert.deepEqual(guided(body({ authoring: undefined })).authoring, {});
    assert.equal(guided(body({ objective: undefined })).lesson.objective, "");
  });
  test("keeps a level's file name, defaulting to main.cpp", () => {
    assert.equal(guided(body({ lesson: lesson({ fileName: " swap.cpp " }) })).lesson.fileName, "swap.cpp");
    assert.equal(guided(body()).lesson.fileName, "main.cpp");
    for (const fileName of ["", "   ", "x".repeat(61), "a\nb", 7]) {
      assert.throws(() => guided(body({ lesson: lesson({ fileName }) })), /file name/);
    }
  });

  test("refuses malformed levels", () => {
    assert.throws(() => parseLevelDefinition(null), /gameId/);
    assert.throws(() => parseLevelDefinition({ ...body(), extra: 1 }), /gameId/);
    refused({ gameId: "BAD" }, /gameId/);
    refused({ title: "a".repeat(121) }, /title/i);
    refused({ title: "bad\u0007" }, /title/i);
    refused({ lesson: "nope" }, /shape/);
    refused({ lesson: { ...lesson(), script: "x" } }, /shape/);
    refused({ lesson: lesson({ source: "" }) }, /program/);
    refused({ lesson: lesson({ source: "x".repeat(12_001) }) }, /program/);
    refused({ lesson: lesson({ source: "int\u0000 main" }) }, /program/);
    refused({ lesson: lesson({ steps: [] }) }, /steps/);
    refused({ lesson: lesson({ steps: Array(65).fill(step()) }) }, /steps/);
    refused({ lesson: lesson({ transfer: "" }) }, /completion question/);
    refused({ authoring: { other: 1 } }, /editor state/);
    refused({ authoring: { hidden: { key: "x".repeat(70_000) } } }, /editor state/);
  });
  test("refuses malformed steps with the step named", () => {
    const withStep = (overrides: Record<string, unknown>) => ({ lesson: lesson({ steps: [step(overrides)] }) });
    refused({ lesson: lesson({ steps: ["x"] }) }, /Step 1/);
    refused(withStep({ line: 99 }), /outside the program/);
    refused(withStep({ choices: ["only"] }), /2 to 16/);
    refused(withStep({ choices: ["same", "same"] }), /same text/);
    refused(withStep({ target: "<b>" }), /destination/);
    refused(withStep({ when: { frames: [] } }), /checkpoint/);
    refused(withStep({ when: { step: -1 } }), /checkpoint/);
    refused(withStep({ errors: null }), /feedback/);
    refused(withStep({ errors: {} }), /feedback/);
    refused(withStep({ errors: { 1: "ok", 2: "no such card" } }), /does not exist/);
    refused(withStep({ hint: "" }), /hint/);
  });
  test("level IDs fit every ID rule, whatever the title", () => {
    for (const title of ["Pointer swap", "123 go", "日本語", "x".repeat(120), "a - - - b ---"]) {
      const id = newLevelId(title, "abcd1234");
      assert.match(id, /^[a-z][a-z0-9-]{1,63}$/);
      const stored = buildStoredLevel(id, guided(body({ title: title.slice(0, 120) })));
      assert.equal(stored.publicConfig.lessonId, id.replace(/^guided-/, ""));
    }
  });
  test("a level the grader would reject fails while saving", () => {
    const definition = guided(body());
    (definition.lesson.steps as any[])[0].hint = "x".repeat(2000);
    assert.throws(() => buildStoredLevel("guided-x", definition), (error: ApiError) => error.code === "INVALID_LEVEL");
  });
});

describe("handler and store wiring", () => {
  const handler = (store: FakeStore) => createHandler({ store, allowedOrigins: ["http://localhost:4173"] });
  test("unknown accounts and paths are refused", async () => {
    const store = new FakeStore(); store.role = null;
    assert.equal((await handler(store)(request("/me", undefined, "user-a"))).status, 401);
    store.role = "instructor";
    assert.equal((await handler(store)(request("/instructor/levels/guided-x/rename", {}, "user-a"))).status, 404);
    assert.equal((await handler(store)(request("/instructor/levels?x=1", undefined, "user-a"))).status, 400);
  });
  test("known database failures become safe API errors", () => {
    for (const [message, status] of [["NOT_INSTRUCTOR", 403], ["LEVEL_NOT_OWNED", 404], ["LEVEL_ID_TAKEN", 409], ["LEVEL_LIMIT", 409]] as const) {
      assert.throws(() => databaseFailure({ message }), (error: ApiError) => error.status === status);
    }
  });
  test("the Supabase store sends each instructor call to the right RPC", async () => {
    const calls: { url: string; body: any }[] = [];
    const store = createSupabaseStore({ url: "http://supabase.test", publishableKey: "public", secretKey: "secret", fetch: (async (input: any, init?: any) => {
      calls.push({ url: String(input), body: init?.body ? JSON.parse(init.body) : null });
      const payload = String(input).includes("/profiles") ? { role: "instructor" } : String(input).includes("list_instructor") ? [] : { id: "guided-x" };
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch });
    assert.equal(await store.getRole("u"), "instructor");
    assert.deepEqual(await store.listInstructorLevels("u"), []);
    assert.equal((await store.saveLevelDraft({ userId: "u", levelId: "guided-x", create: true, gameId: "memory-map", title: "T", publicConfig: {}, solution: {}, authoring: {} })).id, "guided-x");
    assert.equal((await store.publishLevel("u", "guided-x")).id, "guided-x");
    assert.equal((await store.retireLevel("u", "guided-x")).id, "guided-x");
    assert.ok(["list_instructor_levels", "save_level_draft", "publish_level", "retire_level"].every((name) => calls.some((call) => call.url.endsWith(`/rpc/${name}`))));
    assert.equal(calls.find((call) => call.url.endsWith("/rpc/save_level_draft"))!.body.p_create, true);
  });
});
