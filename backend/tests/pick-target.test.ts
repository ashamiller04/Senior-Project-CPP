import test from "node:test";
import assert from "node:assert/strict";
import { gradePickTarget } from "../supabase/functions/_shared/graders/pick-target.ts";
import { ApiError } from "../supabase/functions/_shared/errors.ts";
import { createGraderRegistry } from "../supabase/functions/_shared/registry.ts";
import { createHandler } from "../supabase/functions/game-api/handler.ts";
import { FakeStore, level, request, submission } from "./helpers.ts";

const config = {
  kind: "pick-target", pointer: { name: "map", address: "0x00500BA1" },
  targets: [{ id: "chest1", name: "chest_1", address: "0x00500BA1" }, { id: "chest2", name: "chest_2", address: "0x001200FF" }],
};
const solution = { choice: "chest1" };
const rejects = (fn: () => unknown, status: number) => assert.throws(fn, (error: unknown) => error instanceof ApiError && error.status === status);

test("the chest at the stored address is correct and scores 100", () => {
  assert.deepEqual(gradePickTarget(config, solution, { choice: "chest1" }), {
    correct: true, score: 100, feedback: { kind: "pick-target", choice: "chest1", status: "correct", message: "Correct." },
  });
});

test("another chest scores 0 and explains with addresses, without naming the right chest", () => {
  const result = gradePickTarget(config, solution, { choice: "chest2" });
  assert.equal(result.correct, false); assert.equal(result.score, 0); assert.equal(result.feedback.status, "wrong_target");
  assert.match(result.feedback.message, /&chest_2 is 0x001200FF, but map stores 0x00500BA1/);
  assert.doesNotMatch(result.feedback.message, /chest_1/);
});

test("answers must be exactly one listed choice", () => {
  for (const answer of [null, [], {}, { choice: 1 }, { choice: "chest3" }, { choice: "chest1", extra: true }, { choice: "CHEST1" }]) {
    rejects(() => gradePickTarget(config, solution, answer), 422);
  }
});

test("malformed level content is a configuration error, not a student mistake", () => {
  const target = config.targets[0]!;
  for (const [badConfig, badSolution] of [
    [{ ...config, kind: "memory-map" }, solution],
    [{ ...config, extra: 1 }, solution],
    [{ ...config, pointer: { name: "map", address: "far away" } }, solution],
    [{ ...config, pointer: { name: "2map", address: "0x1" } }, solution],
    [{ ...config, pointer: { name: "map", address: "0x1", hint: "x" } }, solution],
    [{ ...config, targets: [target] }, solution],
    [{ ...config, targets: Array.from({ length: 9 }, (_, index) => ({ ...target, id: `chest${index}` })) }, solution],
    [{ ...config, targets: [target, { ...target }] }, solution],
    [{ ...config, targets: [target, { ...target, id: "Bad Id" }] }, solution],
    [{ ...config, targets: [target, { ...target, id: "chest2", address: "0xZZ" }] }, solution],
    [{ ...config, targets: [target, { ...target, id: "chest2", note: "x" }] }, solution],
    [{ ...config, targets: [target, "chest2"] }, solution],
    [config, { choice: "chest3" }],
    [config, { choice: "chest1", extra: true }],
    [config, null],
    // The recorded solution must be the chest whose address the pointer stores.
    [config, { choice: "chest2" }],
  ] as const) rejects(() => gradePickTarget(badConfig, badSolution, { choice: "chest1" }), 500);
});

test("addresses compare by value, so equal addresses in different case or padding match", () => {
  const padded = { ...config, pointer: { name: "map", address: "0x500ba1" } };
  assert.equal(gradePickTarget(padded, solution, { choice: "chest1" }).correct, true);
});

test("the registry serves pick-target, and submissions through the API record server-calculated results", async () => {
  assert.ok(createGraderRegistry().has("pick-target"));
  const store = new FakeStore();
  store.gradingLevel = { ...level, id: "treasure-ex1-p1", game_id: "treasure-map", grader_key: "pick-target", public_config: config, solution };
  const handler = createHandler({ store, allowedOrigins: ["http://localhost:5173"] });
  const body = (choice: unknown, submissionId: string) => submission({ submissionId, gameId: "treasure-map", levelId: "treasure-ex1-p1", answer: { choice } });
  const wrong = await handler(request("/submissions", body("chest2", "aaaaaaaa-aaaa-4aaa-8aaa-000000000001"), "user-a"));
  assert.equal(wrong.status, 201);
  const wrongBody = await wrong.json();
  assert.equal(wrongBody.correct, false); assert.equal(wrongBody.progress.completed, false);
  const right = await (await handler(request("/submissions", body("chest1", "aaaaaaaa-aaaa-4aaa-8aaa-000000000002"), "user-a"))).json();
  assert.equal(right.correct, true); assert.equal(right.score, 100); assert.equal(right.progress.completed, true);
  assert.equal((await handler(request("/submissions", body("chest9", "aaaaaaaa-aaaa-4aaa-8aaa-000000000003"), "user-a"))).status, 422);
  assert.equal(store.writes, 2);
});
