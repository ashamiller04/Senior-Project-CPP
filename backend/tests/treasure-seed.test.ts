import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { gradePickTarget } from "../supabase/functions/_shared/graders/pick-target.ts";
import { createHandler } from "../supabase/functions/game-api/handler.ts";
import { createPgliteStore, DEMO_TOKEN, openLocalDatabase } from "../dev/local-store.ts";
import { request } from "./helpers.ts";

interface TreasureContent {
  version: number; gameId: string;
  problems: { id: string; draft?: boolean; levelId: string; title: string; map: { name: string; address: string }; chests: { id: string; name: string; address: string }[]; answer: string }[];
}
const content = JSON.parse(readFileSync(new URL("../../content/treasure.json", import.meta.url), "utf8")) as TreasureContent;
// Drafts are hidden in the game and left out of the seed until they are finished.
content.problems = content.problems.filter((problem) => !problem.draft);
const seed = readFileSync(new URL("../supabase/seed-treasure.sql", import.meta.url), "utf8");
const levels = [...seed.matchAll(/\('(treasure-[a-z0-9-]+)', (\d+), 'treasure-map', '([^']+)', 'published', (\d+),\s*\$json\$(.+?)\$json\$::jsonb\)/g)]
  .map((match) => ({ id: match[1]!, version: Number(match[2]), title: match[3]!, sortOrder: Number(match[4]), config: JSON.parse(match[5]!) }));
const solutions = new Map([...seed.matchAll(/\('(treasure-[a-z0-9-]+)', (\d+), '(\{[^']+\})'::jsonb\)/g)]
  .map((match) => [`${match[1]}@${match[2]}`, JSON.parse(match[3]!)]));

test("the treasure seed and content/treasure.json describe the same problems", () => {
  assert.equal(content.gameId, "treasure-map");
  assert.deepEqual(levels.map((level) => level.id), content.problems.map((problem) => problem.levelId));
  content.problems.forEach((problem, index) => {
    const level = levels[index]!;
    assert.equal(level.version, content.version); assert.equal(level.title, problem.title); assert.equal(level.sortOrder, index + 1);
    assert.deepEqual(level.config, {
      kind: "pick-target", pointer: { name: problem.map.name, address: problem.map.address },
      targets: problem.chests.map(({ id, name, address }) => ({ id, name, address })),
    });
    assert.deepEqual(solutions.get(`${level.id}@${level.version}`), { choice: problem.answer });
    // The public configuration never names the answer.
    assert.doesNotMatch(JSON.stringify(level.config), /choice|answer|solution/);
    // The answer is the chest at the address the map stores, and the grader agrees for every chest.
    assert.equal(problem.chests.find((chest) => chest.id === problem.answer)?.address, problem.map.address);
    for (const chest of problem.chests) {
      assert.equal(gradePickTarget(level.config, solutions.get(`${level.id}@${level.version}`), { choice: chest.id }).correct, chest.id === problem.answer);
    }
  });
});

let db: PGlite;
before(async () => { db = await openLocalDatabase(); });
after(async () => { await db.close(); });

test("seeding activates the treasure game in place of the game-2 placeholder", async () => {
  const games = (await db.query<{ id: string; status: string; grader_key: string | null }>("select id, status, grader_key from public.games order by sort_order")).rows;
  assert.deepEqual(games, [
    { id: "memory-map", status: "active", grader_key: "memory-map" },
    { id: "treasure-map", status: "active", grader_key: "pick-target" },
    { id: "memory-leaks", status: "active", grader_key: "leak-fix" },
  ]);
  // A database seeded before this change still has game-2; rerunning the seed removes it, unless it has levels.
  await db.exec("insert into public.games(id, title, status) values ('game-2', 'Game 2', 'planned')");
  await db.exec(seed);
  assert.equal((await db.query("select 1 from public.games where id = 'game-2'")).rows.length, 0);
  await db.exec("insert into public.games(id, title, status) values ('game-2', 'Game 2', 'planned'); insert into public.levels(id, version, game_id, title, public_config) values ('kept', 1, 'game-2', 'Kept', '{}')");
  await db.exec(seed);
  assert.equal((await db.query("select 1 from public.games where id = 'game-2'")).rows.length, 1);
  await db.exec("delete from public.levels where id = 'kept'; delete from public.games where id = 'game-2'");
});

test("the real handler grades and records treasure submissions over the seeded database", async () => {
  const handler = createHandler({ store: createPgliteStore(db), allowedOrigins: ["http://127.0.0.1:4173"] });
  const catalog = await (await handler(request("/games/treasure-map/levels"))).json();
  assert.deepEqual(catalog.levels.map((level: { id: string }) => level.id), content.problems.map((problem) => problem.levelId));
  assert.doesNotMatch(JSON.stringify(catalog), /"choice"/);
  const problem = content.problems[1]!, wrong = problem.chests.find((chest) => chest.id !== problem.answer)!;
  const submit = (choice: string, submissionId: string) => handler(request("/submissions",
    { submissionId, gameId: "treasure-map", levelId: problem.levelId, levelVersion: content.version, answer: { choice } }, DEMO_TOKEN));
  const miss = await submit(wrong.id, "cccccccc-cccc-4ccc-8ccc-000000000001");
  assert.equal(miss.status, 201);
  assert.equal((await miss.json()).feedback.status, "wrong_target");
  const hit = await (await submit(problem.answer, "cccccccc-cccc-4ccc-8ccc-000000000002")).json();
  assert.equal(hit.correct, true);
  const progress = (await (await handler(request("/progress?gameId=treasure-map", undefined, DEMO_TOKEN))).json()).progress;
  assert.deepEqual(progress.map((row: { levelId: string; completed: boolean; attemptCount: number }) => [row.levelId, row.completed, row.attemptCount]), [[problem.levelId, true, 2]]);
});
