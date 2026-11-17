import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { gradeLeakFix } from "../supabase/functions/_shared/graders/leak-fix.ts";
import { buildStoredLevel, newLevelId, parseLevelDefinition } from "../supabase/functions/_shared/level-content.ts";
import { createGraderRegistry } from "../supabase/functions/_shared/registry.ts";
import type { ApiError } from "../supabase/functions/_shared/errors.ts";
import { createHandler } from "../supabase/functions/game-api/handler.ts";
import { createPgliteStore, DEMO_INSTRUCTOR_TOKEN, DEMO_TOKEN, openLocalDatabase } from "../dev/local-store.ts";
// @ts-expect-error The generator is a plain script without type declarations.
import { memoryLeakLevels, memoryLeaksSeedSql } from "../scripts/generate-memory-leaks-seed.mjs";
import { request } from "./helpers.ts";

interface Exercise { id: string; levelId: string; title: string; prompt: string; code: string; solution: string; addedLines: string[] }
const content = JSON.parse(readFileSync(new URL("../../content/memory-leaks.json", import.meta.url), "utf8")) as { version: number; gameId: string; exercises: Exercise[] };
const seed = readFileSync(new URL("../supabase/seed-memory-leaks.sql", import.meta.url), "utf8");
const config = (exercise: Exercise) => ({ kind: "leak-fix", title: exercise.title, prompt: exercise.prompt, code: exercise.code });
const grade = (exercise: Exercise, code: string) => gradeLeakFix(config(exercise), { code: exercise.solution }, { code });
const score = content.exercises.find((exercise) => exercise.id === "score")!;
const array = content.exercises.find((exercise) => exercise.id === "array")!;

describe("leak-fix grader runs the program in Lobster", () => {
  test("every exercise's starter leaks and its solution passes", () => {
    assert.equal(createGraderRegistry().get("leak-fix")?.grade, gradeLeakFix);
    for (const exercise of content.exercises) {
      const starter = grade(exercise, exercise.code);
      assert.equal(starter.feedback.status, "leaked", exercise.id);
      assert.equal(starter.score, 0);
      assert.ok(starter.feedback.leaks.length >= 1 && starter.feedback.leaks.every((leak) => leak.line !== null), exercise.id);
      const fixed = grade(exercise, exercise.solution);
      assert.deepEqual([fixed.correct, fixed.score, fixed.feedback.status, fixed.feedback.leaks], [true, 100, "correct", []], exercise.id);
      // The solution differs from the starter exactly by the highlighted lines.
      const remaining = exercise.solution.split("\n");
      for (const line of exercise.addedLines) remaining.splice(remaining.indexOf(line), 1);
      assert.equal(remaining.join("\n"), exercise.code, exercise.id);
    }
  });

  test("reports where each leaked allocation was made", () => {
    const two = content.exercises.find((exercise) => exercise.id === "two-allocations")!;
    assert.deepEqual(grade(two, two.code).feedback.leaks, [{ type: "int", size: 4, line: 2 }, { type: "int", size: 4, line: 3 }]);
    assert.deepEqual(grade(array, array.code).feedback.leaks, [{ type: "int[3]", size: 12, line: 2 }]);
  });

  test("mismatched and repeated deletes fail with a specific message", () => {
    const double = grade(score, score.solution.replace("  delete score;", "  delete score;\n  delete score;"));
    assert.equal(double.feedback.status, "runtime_error");
    assert.match(double.feedback.message, /^Line 5 deletes memory that was already freed/);
    const scalarDelete = grade(array, array.solution.replace("delete[] values", "delete values"));
    assert.equal(scalarDelete.feedback.status, "runtime_error");
    assert.match(scalarDelete.feedback.message, /delete on an array.*delete\[\]/);
    const arrayDelete = grade(score, score.solution.replace("delete score", "delete[] score"));
    assert.match(arrayDelete.feedback.message, /delete\[\] on a single object/);
    assert.match(grade(score, "int main() {\n  int x = 42;\n  int* p = &x;\n  delete p;\n  return x;\n}").feedback.message, /did not come from new/);
  });

  test("a fix must keep the program's result", () => {
    const early = grade(score, "int main() {\n  int* score = new int(42);\n  delete score;\n  int result = *score;\n  return result;\n}");
    assert.equal(early.feedback.status, "wrong_result");
    assert.match(early.feedback.message, /already freed/);
    const changed = grade(score, "int main() {\n  int* score = new int(42);\n  delete score;\n  return 0;\n}");
    assert.deepEqual([changed.feedback.status, changed.correct], ["wrong_result", false]);
    assert.equal(changed.feedback.message, "No memory leaks, but main returns 0, a different value than the original program. A fix should only add cleanup.");
    assert.doesNotMatch(changed.feedback.message, /42/);
    const printed = grade(score, "#include <iostream>\nusing namespace std;\nint main() {\n  int* score = new int(42);\n  int result = *score;\n  delete score;\n  cout << result;\n  return result;\n}");
    assert.match(printed.feedback.message, /prints different output than the original program/);
  });

  test("a fix must keep the starter's allocations", () => {
    const fake = grade(array, "int main(){ return 15; }");
    assert.deepEqual([fake.correct, fake.score, fake.feedback.status, fake.feedback.leaks], [false, 0, "removed_allocation", []]);
    assert.equal(fake.feedback.message, "Your program no longer allocates the int[3] that the original creates. Keep the allocation and free it.");
    const record = content.exercises.find((exercise) => exercise.id === "record")!;
    assert.match(grade(record, "int main(){ return 9; }").feedback.message, /no longer allocates the Record/);
    const two = content.exercises.find((exercise) => exercise.id === "two-allocations")!;
    assert.equal(grade(two, "int main() {\n  int* first = new int(8);\n  int sum = *first + 13;\n  delete first;\n  return sum;\n}").feedback.status, "removed_allocation");
    for (const exercise of content.exercises) assert.equal(grade(exercise, exercise.solution).correct, true, exercise.id);
    // A starter that cannot run is the level's fault, never the student's.
    assert.throws(() => gradeLeakFix({ ...config(score), code: "int main() {\n  int* p = nullptr;\n  return *p;\n}" }, { code: score.solution }, { code: score.solution }),
      (error: ApiError) => error.status === 500);
  });

  test("programs that would exhaust the function's memory or CPU stop with a runtime_error", () => {
    const cases: [string, RegExp][] = [
      ["int g[10000000];\nint main() { return 42; }", /array of 10,000,000 elements .* limited to 32 KiB/],
      ["int main() {\n  int a[10000000];\n  return 42;\n}", /array of 10,000,000 elements .* limited to 32 KiB/],
      ["int g[1000000];\nint main() { return 42; }", /array of 1,000,000 elements/],
      [`#include <iostream>\nusing namespace std;\nint main() {\n  while (true) {\n    cout << "${"x".repeat(11000)}";\n  }\n}`, /printed more than 64 KB of output/],
      ["int main() {\n  for (int i = 0; i < 100000; i++) {\n    new char('a');\n  }\n  return 42;\n}", /did not finish within 20,000 steps/],
      ["int main() {\n  for (int i = 0; i < 100000; i++) {\n    char* p = new char[256];\n    delete[] p;\n  }\n  return 42;\n}", /created more than 50,000 objects/],
    ];
    for (const [code, message] of cases) {
      globalThis.gc?.();
      const heap = process.memoryUsage().heapUsed, started = performance.now();
      const result = grade(score, code);
      const ms = performance.now() - started, grewMB = (process.memoryUsage().heapUsed - heap) / 1e6;
      assert.deepEqual([result.correct, result.feedback.status], [false, "runtime_error"], code.slice(0, 40));
      assert.match(result.feedback.message, message);
      // Loose bounds: hosted functions have about 256 MB and 2 s of CPU.
      assert.ok(ms < 3000 && grewMB < 150, `${code.slice(0, 40)}: ${ms.toFixed(0)} ms, ${grewMB.toFixed(0)} MB`);
    }
  });

  test("programs that do not compile, loop forever, or wait for input fail without hanging", () => {
    const broken = grade(score, "int main() {\n  int* score = new int(42)\n  return 0;\n}");
    assert.equal(broken.feedback.status, "compile_error");
    assert.match(broken.feedback.message, /does not compile\. Line 3/);
    const started = Date.now();
    const loop = grade(score, "int main() {\n  while (true) {}\n}");
    assert.equal(loop.feedback.status, "runtime_error");
    assert.match(loop.feedback.message, /did not finish within 20,000 steps/);
    assert.ok(Date.now() - started < 5000);
    assert.match(grade(score, "int f() { return f(); }\nint main() {\n  return f();\n}").feedback.message, /Call stack limit/);
    assert.match(grade(score, "#include <iostream>\nusing namespace std;\nint main() {\n  int x;\n  cin >> x;\n  return 42;\n}").feedback.message, /keyboard input/);
    assert.match(grade(score, "int main() {\n  int* p = nullptr;\n  return *p;\n}").feedback.message, /^Line 3 stops the program/);
  });

  test("answers must be exactly one program string", () => {
    for (const answer of [null, {}, { code: "" }, { code: "  " }, { code: 7 }, { code: "x".repeat(12_001) }, { code: "int main() {}", extra: 1 }, { code: "int\u0000 main" }]) {
      assert.throws(() => gradeLeakFix(config(score), { code: score.solution }, answer), (error: ApiError) => error.status === 422 && error.code === "INVALID_ANSWER");
    }
  });

  test("misconfigured levels are a server error, never a student's", () => {
    const bad = [
      [{ ...config(score), kind: "pick-target" }, { code: score.solution }],
      [config(score), { code: score.solution, extra: 1 }],
      [config(score), { code: score.code }],
      [config(score), { code: "int main() {" }],
    ];
    for (const [levelConfig, solution] of bad) {
      assert.throws(() => gradeLeakFix(levelConfig, solution, { code: score.solution }), (error: ApiError) => error.status === 500);
    }
  });

  test("reference results are cached without growing forever", () => {
    for (let value = 0; value < 70; value++) {
      const program = `int main() {\n  return ${value};\n}`;
      assert.equal(gradeLeakFix({ kind: "leak-fix", title: "t", prompt: "p", code: program }, { code: program }, { code: program }).correct, true);
    }
  });
});

describe("seed-memory-leaks.sql matches content/memory-leaks.json", () => {
  test("the committed seed is the generator's output for the content file", () => {
    assert.equal(seed, memoryLeaksSeedSql(content));
    const levels = memoryLeakLevels(content) as { id: string; publicConfig: Record<string, unknown>; solution: Record<string, unknown> }[];
    assert.deepEqual(levels.map((level) => level.id), ["memory-leaks-array", "memory-leaks-function-pointer", "memory-leaks-record", "memory-leaks-score", "memory-leaks-two-allocations",
      "memory-leaks-returned-pointer", "memory-leaks-linked-nodes", "memory-leaks-pointer-array"]);
    for (const level of levels) {
      assert.deepEqual(Object.keys(level.publicConfig), ["kind", "title", "prompt", "code"]);
      assert.doesNotMatch(JSON.stringify(level.publicConfig), /solution/);
    }
  });
  test("the generator refuses malformed content", () => {
    const exercise = content.exercises[0]!;
    for (const broken of [null, { ...content, gameId: "x" }, { ...content, exercises: [] }, { ...content, exercises: [exercise, exercise] },
      { ...content, exercises: [{ ...exercise, levelId: "other" }] }, { ...content, exercises: [{ ...exercise, solution: "" }] },
      { ...content, exercises: [{ ...exercise, code: "$json$" }] }]) {
      assert.throws(() => memoryLeaksSeedSql(broken), /Invalid memory-leaks\.json/);
    }
  });
});

describe("Memory Leak Fix-It over the seeded database", () => {
  let db: PGlite;
  let handler: (request: Request) => Promise<Response>;
  before(async () => {
    db = await openLocalDatabase();
    handler = createHandler({ store: createPgliteStore(db), allowedOrigins: ["http://127.0.0.1:4173"] });
  });
  after(async () => { await db.close(); });
  let sequence = 0;
  const submit = (levelId: string, code: string, levelVersion = content.version) => handler(request("/submissions",
    { submissionId: `dddddddd-0000-4000-8000-${String(++sequence).padStart(12, "0")}`, gameId: "memory-leaks", levelId, levelVersion, answer: { code } }, DEMO_TOKEN));

  test("the game replaces the game-3 placeholder, which is kept only if it has levels", async () => {
    const games = await (await handler(request("/games"))).json();
    assert.deepEqual(games.games.find((game: { id: string }) => game.id === "memory-leaks"),
      { id: "memory-leaks", title: "Memory Leak Fix-It", description: "Fix C++ programs that leak heap memory; the server runs each fix to check it.", status: "active", submissionSupported: true });
    assert.ok(!games.games.some((game: { id: string }) => game.id === "game-3"));
    await db.exec("insert into public.games(id, title, status) values ('game-3', 'Game 3', 'planned')");
    await db.exec(seed);
    assert.equal((await db.query("select 1 from public.games where id = 'game-3'")).rows.length, 0);
    await db.exec("insert into public.games(id, title, status) values ('game-3', 'Game 3', 'planned'); insert into public.levels(id, version, game_id, title, public_config) values ('kept', 1, 'game-3', 'Kept', '{}')");
    await db.exec(seed);
    assert.equal((await db.query("select 1 from public.games where id = 'game-3'")).rows.length, 1);
    await db.exec("delete from public.levels where id = 'kept'; delete from public.games where id = 'game-3'");
  });

  test("the catalog shows starters only, and the server grades and records real runs", async () => {
    const catalog = (await (await handler(request("/games/memory-leaks/levels"))).json()).levels as { id: string; public_config: Record<string, unknown> }[];
    assert.deepEqual(catalog.map((level) => level.id), content.exercises.map((exercise) => exercise.levelId));
    catalog.forEach((level, index) => assert.deepEqual(level.public_config, config(content.exercises[index]!)));
    assert.doesNotMatch(JSON.stringify(catalog), /delete/);

    const leaked = await submit(score.levelId, score.code);
    assert.equal(leaked.status, 201);
    const leakedBody = await leaked.json();
    assert.deepEqual([leakedBody.correct, leakedBody.feedback.kind, leakedBody.feedback.status], [false, "leak-fix", "leaked"]);
    assert.deepEqual(leakedBody.feedback.leaks, [{ type: "int", size: 4, line: 2 }]);
    const fixed = await (await submit(score.levelId, score.solution)).json();
    assert.deepEqual([fixed.correct, fixed.score, fixed.progress.completed, fixed.progress.attemptCount], [true, 100, true, 2]);
    const progress = (await (await handler(request("/progress?gameId=memory-leaks", undefined, DEMO_TOKEN))).json()).progress;
    assert.deepEqual(progress.map((row: { levelId: string; completed: boolean }) => [row.levelId, row.completed]), [[score.levelId, true]]);
    assert.equal((await handler(request("/submissions", { submissionId: "dddddddd-0000-4000-8000-999999999999", gameId: "memory-leaks", levelId: score.levelId, levelVersion: 1, answer: { code: score.solution, choice: "x" } }, DEMO_TOKEN))).status, 422);
  });

  test("instructors create leak levels that the server checks by running both programs", async () => {
    const save = (body: Record<string, unknown>, path = "/instructor/levels") => handler(request(path, { gameId: "memory-leaks", title: "Lost total", prompt: "Free the heap value before main returns.", code: score.code, solution: score.solution, ...body }, DEMO_INSTRUCTOR_TOKEN));
    const noLeak = await save({ code: score.solution });
    assert.equal(noLeak.status, 422);
    assert.match((await noLeak.json()).error.message, /starter program already frees all of its memory/);
    assert.match((await (await save({ solution: score.code })).json()).error.message, /solution still leaks/);
    assert.match((await (await save({ solution: "int main() {" })).json()).error.message, /solution cannot run/);
    assert.match((await (await save({ code: "int main() {" })).json()).error.message, /starter program must run and leak/);
    const dropped = await save({ solution: "int main() {\n  return 42;\n}" });
    assert.equal(dropped.status, 422);
    assert.equal((await dropped.json()).error.message, "The solution no longer allocates the int that the starter creates. A fix should only add cleanup.");
    assert.match((await (await save({ prompt: "" })).json()).error.message, /prompt/);
    assert.match((await (await save({ objective: "" })).json()).error.message, /gameId, title, prompt, code, and solution/);
    assert.equal((await handler(request("/instructor/levels", { gameId: "memory-leaks", title: "x", prompt: "y", code: score.code, solution: score.solution }, DEMO_TOKEN))).status, 403);

    const created = await save({});
    assert.equal(created.status, 201);
    const level = (await created.json()).level;
    assert.match(level.id, /^memory-leaks-lost-total-[0-9a-f]{8}$/);
    assert.deepEqual([level.gameId, level.status, level.lesson, level.authoring], ["memory-leaks", "draft",
      { kind: "leak-fix", title: "Lost total", prompt: "Free the heap value before main returns.", code: score.code }, { solution: score.solution }]);
    const updated = await (await save({ title: "Lost total, again" }, `/instructor/levels/${level.id}/draft`)).json();
    assert.equal(updated.level.title, "Lost total, again");
    assert.equal((await save({}, `/instructor/levels/${level.id}/publish`)).status, 200);

    const listed = (await (await handler(request("/instructor/levels", undefined, DEMO_INSTRUCTOR_TOKEN))).json()).levels as { id: string; gameId: string }[];
    assert.equal(listed.find((item) => item.id === level.id)?.gameId, "memory-leaks");
    const catalog = (await (await handler(request("/games/memory-leaks/levels"))).json()).levels as { id: string; public_config: unknown }[];
    assert.deepEqual(catalog.find((item) => item.id === level.id)?.public_config, { kind: "leak-fix", title: "Lost total, again", prompt: "Free the heap value before main returns.", code: score.code });
    // The game's own grader applies: the level stores no guided-step override.
    assert.equal((await db.query<{ grader_key: string | null }>("select grader_key from public.levels where id = $1", [level.id])).rows[0]!.grader_key, null);
    assert.equal((await (await submit(level.id, score.code, 1)).json()).feedback.status, "leaked");
    assert.equal((await (await submit(level.id, score.solution, 1)).json()).correct, true);
  });

  test("leak level IDs and stored rows keep the solution private", () => {
    assert.match(newLevelId("Lost total", "abcd1234", "memory-leaks"), /^memory-leaks-lost-total-abcd1234$/);
    const stored = buildStoredLevel("memory-leaks-x", parseLevelDefinition({ gameId: "memory-leaks", title: " T ", prompt: " P ", code: score.code, solution: score.solution }));
    assert.deepEqual(stored.publicConfig, { kind: "leak-fix", title: "T", prompt: "P", code: score.code });
    assert.deepEqual(stored.solution, { code: score.solution });
    assert.throws(() => parseLevelDefinition({ gameId: "memory-leaks", title: "T", prompt: "P", code: "", solution: score.solution }), /starter program/);
    // Every seeded exercise passes instructor verification.
    for (const exercise of content.exercises) {
      assert.doesNotThrow(() => buildStoredLevel(exercise.levelId, parseLevelDefinition({ gameId: "memory-leaks", title: exercise.title, prompt: exercise.prompt, code: exercise.code, solution: exercise.solution })), exercise.id);
    }
  });
});
