import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gradeGuidedStep } from "../supabase/functions/_shared/graders/guided-step.ts";
import { openLocalDatabase } from "../dev/local-store.ts";
import { guidedLevels, guidedSeed } from "./helpers.ts";

interface Puzzles {
  version: number;
  lessons: { id: string; title: string; steps: { line: number; choices: string[]; target: string; errors?: Record<string, string>; hint?: string; targetError?: string }[] }[];
}
const load = (path: string) => {
  const text = readFileSync(path, "utf8");
  return { path, text, data: JSON.parse(text) as Puzzles };
};
const script = fileURLToPath(new URL("../scripts/generate-guided-seed.mjs", import.meta.url));
// The repository copy is the default source. PUZZLES_JSON can name a newer copy (such as the frontend branch's file)
// when this branch's content/puzzles.json has not caught up with the committed seed.
const repository = load(fileURLToPath(new URL("../../content/puzzles.json", import.meta.url)));
const seedVersion = guidedLevels[0]!.version;
const source = [process.env.PUZZLES_JSON ? load(process.env.PUZZLES_JSON) : null, repository]
  .find((candidate) => candidate?.data.version === seedVersion) ?? null;
const unmatched = source ? false
  : `seed is content version ${seedVersion}; content/puzzles.json is version ${repository.data.version}. Set PUZZLES_JSON to the matching file.`;
const puzzles = (source ?? repository).data;

let dir: string;
before(() => { dir = mkdtempSync(join(tmpdir(), "guided-seed-")); });
after(() => { rmSync(dir, { recursive: true, force: true }); });

function generate(input: unknown, name: string) {
  const inputPath = join(dir, `${name}.json`), outputPath = join(dir, `${name}.sql`);
  writeFileSync(inputPath, typeof input === "string" ? input : JSON.stringify(input));
  const run = spawnSync(process.execPath, [script, inputPath, outputPath], { encoding: "utf8" });
  return { ...run, sql: run.status === 0 ? readFileSync(outputPath, "utf8") : "" };
}

test("the committed seed is not older than the repository's lessons", () => {
  assert(repository.data.version <= seedVersion, "content/puzzles.json is newer than the seed. Rerun: npm run seed:guided -- ../content/puzzles.json");
});

test("the generator is deterministic", () => {
  const first = generate(repository.text, "first"), second = generate(repository.text, "second");
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.sql, second.sql);
});

test("the committed guided seed matches its source lessons exactly", { skip: unmatched }, () => {
  const generated = generate(source!.text, "current");
  assert.equal(generated.status, 0, generated.stderr);
  assert.equal(generated.sql, guidedSeed.replaceAll("\r\n", "\n"), "Rerun: npm run seed:guided -- <path-to-puzzles.json>");
});

test("generated levels match the shape of their source puzzles.json", { skip: unmatched }, () => {
  assert.deepEqual(guidedLevels.map((level) => level.id), puzzles.lessons.map((lesson) => `guided-${lesson.id}`));
  puzzles.lessons.forEach((lesson, index) => {
    const level = guidedLevels[index]!;
    assert.equal(level.version, puzzles.version);
    assert.deepEqual(level.config, { kind: "guided-step", lessonId: lesson.id, title: lesson.title, stepCount: lesson.steps.length });
    assert.deepEqual(level.solution, { steps: lesson.steps.map((step) => ({
      line: step.line, choice: step.choices[0], target: step.target, errors: step.errors ?? {}, choices: step.choices, hint: step.hint ?? "",
      ...(step.targetError === undefined ? {} : { targetError: step.targetError }),
    })) });
    // Every generated lesson passes the grader's strict validation, and its authored path completes it.
    level.solution.steps.forEach((step, stepIndex) => {
      const result = gradeGuidedStep(level.config, level.solution, { stepIndex, choice: step.choice, target: step.target });
      assert.equal(result.feedback.status, "correct");
      assert.equal(result.score === 100, stepIndex === lesson.steps.length - 1);
    });
  });
});

test("the generator rejects malformed lessons and requires an input path", () => {
  const usage = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(usage.status, 2); assert.match(usage.stderr, /Usage/);
  const lesson = puzzles.lessons[0]!;
  for (const bad of [
    {}, { version: 0, lessons: [lesson] }, { version: 1, lessons: [] }, { version: 1, lessons: [lesson, lesson] },
    { version: 1, lessons: [{ ...lesson, id: "Bad Id" }] }, { version: 1, lessons: [{ ...lesson, title: "" }] },
    { version: 1, lessons: [{ ...lesson, steps: [] }] }, { version: 1, lessons: [{ ...lesson, steps: [{ ...lesson.steps[0]!, choices: ["one"] }] }] },
    { version: 1, lessons: [{ ...lesson, steps: [{ ...lesson.steps[0]!, target: 5 }] }] },
    { version: 1, lessons: [{ ...lesson, steps: [{ ...lesson.steps[0]!, targetError: "" }] }] },
    { version: 1, lessons: [{ ...lesson, title: "$json$" }] },
  ]) assert.notEqual(generate(bad, "bad").status, 0, JSON.stringify(bad).slice(0, 80));
});

test("a new content version retires the previous guided levels and removed lessons", async () => {
  const next = { ...puzzles, version: seedVersion + 1, lessons: puzzles.lessons.slice(1) };
  const generated = generate(next, "next");
  assert.equal(generated.status, 0, generated.stderr);
  const db = await openLocalDatabase();
  try {
    // A published instructor level shares the guided- prefix but is never the seed's to retire.
    const instructor = "00000000-0000-4000-8000-0000000000aa";
    await db.query("insert into auth.users(id) values ($1)", [instructor]);
    await db.query("insert into public.levels(id,version,game_id,title,status,public_config,created_by) values ('guided-mine-1a2b3c4d',1,'memory-map','Mine','published','{}',$1)", [instructor]);
    await db.exec(generated.sql);
    assert.equal((await db.query<{ status: string }>("select status from public.levels where id = 'guided-mine-1a2b3c4d'")).rows[0]?.status, "published");
    await db.query("delete from public.levels where id = 'guided-mine-1a2b3c4d'");
    const rows = (await db.query<{ id: string; version: number; status: string }>(
      "select id, version, status from public.levels where id like 'guided-%' order by id, version")).rows;
    for (const seeded of guidedLevels) {
      assert.equal(rows.find((row) => row.id === seeded.id && row.version === seedVersion)?.status, "retired", seeded.id);
    }
    const expected = next.lessons.map((lesson) => `guided-${lesson.id}@${next.version}`).sort();
    assert.deepEqual(rows.filter((row) => row.status === "published").map((row) => `${row.id}@${row.version}`).sort(), expected);
    // Rerunning the same seed is idempotent.
    await db.exec(generated.sql);
    assert.equal((await db.query("select * from public.levels where id like 'guided-%' and status = 'published'")).rows.length, expected.length);
  } finally {
    await db.close();
  }
});
