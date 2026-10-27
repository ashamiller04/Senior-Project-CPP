import test from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "../supabase/functions/_shared/errors.ts";
import { DEFAULT_MESSAGES, gradeGuidedStep, guidedStepGrader, MAX_GUIDED_STEPS } from "../supabase/functions/_shared/graders/guided-step.ts";
import { createGraderRegistry } from "../supabase/functions/_shared/registry.ts";
import { guidedFixture, guidedLevels } from "./helpers.ts";

// Unit tests use a self-contained fixture; seed-wide checks below iterate whatever lessons are generated.
const { config, solution } = guidedFixture;
const stepCount = solution.steps.length;
const grade = (answer: unknown, c: unknown = config, s: unknown = solution) => gradeGuidedStep(c, s, answer);
const fails = (fn: () => unknown, status: number) => assert.throws(fn, (error: unknown) => error instanceof ApiError && error.status === status);
const clone = <T>(value: T): T => structuredClone(value);

test("the guided-step grader is registered alongside memory-map", () => {
  const registry = createGraderRegistry();
  assert.equal(registry.get("guided-step"), guidedStepGrader);
  assert(registry.has("memory-map"));
});

test("a correct move scores the furthest step reached and only the final step scores 100", () => {
  assert.deepEqual(solution.steps.map((step, stepIndex) => grade({ stepIndex, choice: step.choice, target: step.target }).score), [33, 67, 100]);
  const result = grade({ stepIndex: 0, choice: "int x = 5", target: "frame:main" });
  assert.deepEqual(result, { correct: true, score: 33, feedback: { kind: "guided-step", stepIndex: 0, stepCount, status: "correct", message: "Correct." } });
});

test("every non-final step of the largest permitted lesson stays below 100", () => {
  for (let k = 1; k < MAX_GUIDED_STEPS; k++) assert(Math.round(100 * k / MAX_GUIDED_STEPS) < 100);
});

test("wrong choices use the authored message keyed by the authored choice index, else the default", () => {
  const authored = grade({ stepIndex: 1, choice: "new int[7]", target: "heap" });
  assert.deepEqual(authored, { correct: false, score: 0, feedback: { kind: "guided-step", stepIndex: 1, stepCount, status: "wrong_choice", message: "Brackets allocate an array." } });
  assert.equal(grade({ stepIndex: 1, choice: "p = 7", target: "stack" }).feedback.message, "Values are not addresses.");
  const fallback = grade({ stepIndex: 1, choice: "int(7)", target: "heap" });
  assert.equal(fallback.feedback.status, "wrong_choice"); assert.equal(fallback.feedback.message, DEFAULT_MESSAGES.wrong_choice);
  assert.equal(grade({ stepIndex: 0, choice: "delete x", target: "frame:main" }).feedback.message, DEFAULT_MESSAGES.wrong_choice);
});

test("the right choice at the wrong destination uses targetError when authored, else the default", () => {
  const authored = grade({ stepIndex: 1, choice: "new int(7)", target: "frame:main" });
  assert.equal(authored.correct, false); assert.equal(authored.score, 0);
  assert.equal(authored.feedback.status, "wrong_target"); assert.equal(authored.feedback.message, "Allocations do not live in a frame.");
  const fallback = grade({ stepIndex: 2, choice: "delete p", target: "heap:1" });
  assert.equal(fallback.feedback.status, "wrong_target"); assert.equal(fallback.feedback.message, DEFAULT_MESSAGES.wrong_target);
});

test("a label not offered on this step is unknown_choice, regardless of destination", () => {
  for (const choice of ["delete everything", "int x = 5", "NEW INT(7)", " new int(7)"]) {
    const result = grade({ stepIndex: 1, choice, target: "heap" });
    assert.equal(result.feedback.status, "unknown_choice", choice); assert.equal(result.score, 0);
    assert.equal(result.feedback.message, DEFAULT_MESSAGES.unknown_choice);
  }
});

test("default messages name no piece or destination", () => {
  for (const message of Object.values(DEFAULT_MESSAGES)) {
    assert(!/heap|stack|frame:|object:/.test(message), message);
    for (const step of solution.steps) assert(!message.includes(step.choice));
  }
});

test("every generated lesson validates, completes on its authored path, and never echoes a destination ID", () => {
  assert(guidedLevels.length > 0);
  for (const level of guidedLevels) {
    const steps = level.solution.steps;
    steps.forEach((step, stepIndex) => {
      const correct = gradeGuidedStep(level.config, level.solution, { stepIndex, choice: step.choice, target: step.target });
      assert.equal(correct.feedback.status, "correct");
      assert.equal(correct.score === 100, stepIndex === steps.length - 1);
      const wrong = step.choices.slice(1).map((choice) => gradeGuidedStep(level.config, level.solution, { stepIndex, choice, target: step.target }).feedback);
      const misplaced = gradeGuidedStep(level.config, level.solution, { stepIndex, choice: step.choice, target: step.target === "stack" ? "heap" : "stack" }).feedback;
      assert.equal(misplaced.status, "wrong_target");
      assert.equal(misplaced.message, step.targetError ?? DEFAULT_MESSAGES.wrong_target);
      for (const feedback of wrong) {
        assert.equal(feedback.status, "wrong_choice");
        // A wrong-choice message must not name the expected piece.
        assert(!feedback.message.includes(step.choice), `${level.id} ${stepIndex}: ${feedback.message}`);
      }
      // Structured IDs (heap:0, frame:main, object:main:p) never appear; bare region words may occur in authored prose.
      for (const feedback of [...wrong, misplaced]) {
        if (step.target.includes(":")) assert(!feedback.message.includes(step.target), `${level.id} ${stepIndex}: ${feedback.message}`);
      }
    });
  }
});

test("answers are strictly validated", () => {
  const good = { stepIndex: 0, choice: "int x = 5", target: "frame:main" };
  for (const answer of [
    null, [], "move", {}, { ...good, extra: true }, { stepIndex: 0, choice: good.choice },
    { ...good, stepIndex: -1 }, { ...good, stepIndex: stepCount }, { ...good, stepIndex: 1.5 }, { ...good, stepIndex: "0" },
    { ...good, choice: "" }, { ...good, choice: 4 }, { ...good, choice: "x".repeat(121) }, { ...good, choice: "delete\np" },
    { ...good, target: "" }, { ...good, target: 7 }, { ...good, target: "heap 0" }, { ...good, target: "h".repeat(129) }, { ...good, target: ":heap" },
  ]) fails(() => grade(answer), 422);
});

test("invalid public configuration or private solution is a safe configuration error", () => {
  const configs: unknown[] = [
    null, { ...config, kind: "memory-map" }, { ...config, extra: 1 }, { ...config, lessonId: "Bad Id" },
    { ...config, title: "" }, { ...config, stepCount: 0 }, { ...config, stepCount: MAX_GUIDED_STEPS + 1 }, { ...config, stepCount: stepCount + 1 },
  ];
  for (const bad of configs) fails(() => grade({ stepIndex: 0, choice: "x", target: "stack" }, bad), 500);
  const mutate = (change: (step: Record<string, unknown>) => void, extra?: (s: Record<string, unknown>) => void) => {
    const copy = clone(solution) as unknown as { steps: Record<string, unknown>[] } & Record<string, unknown>;
    change(copy.steps[0]!); extra?.(copy); return copy;
  };
  const solutions: unknown[] = [
    null, { steps: "none" }, mutate(() => {}, (s) => { s.extra = 1; }),
    mutate((step) => { step.extra = 1; }), mutate((step) => { step.line = 0; }), mutate((step) => { step.line = "6"; }),
    mutate((step) => { step.choices = ["only"]; step.choice = "only"; }), mutate((step) => { step.choices = Array.from({ length: 17 }, (_, i) => `c${i}`); step.choice = "c0"; }),
    mutate((step) => { step.choices = ["a", "a"]; step.choice = "a"; }), mutate((step) => { step.choices = ["a", 2]; step.choice = "a"; }),
    mutate((step) => { step.choice = (step.choices as string[])[1]; }), mutate((step) => { step.target = "bad target"; }),
    mutate((step) => { step.hint = 5; }), mutate((step) => { step.errors = []; }), mutate((step) => { step.errors = { 0: "x" }; }),
    mutate((step) => { step.errors = { 9: "x" }; }), mutate((step) => { step.errors = { one: "x" }; }), mutate((step) => { step.errors = { 1: "" }; }),
    mutate((step) => { step.targetError = ""; }), mutate((step) => { step.targetError = 3; }), mutate((step) => { step.targetError = "x".repeat(501); }),
  ];
  for (const bad of solutions) fails(() => grade({ stepIndex: 0, choice: "x", target: "stack" }, config, bad), 500);
});
