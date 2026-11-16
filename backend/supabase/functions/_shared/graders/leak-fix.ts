import type { GameGrader, Grade, LeakFixFeedback } from "../contracts.ts";
import { badAnswer, configurationError } from "../errors.ts";
import { hasOnlyKeys, isRecord } from "../validation.ts";
// The browser runs the same checker: ../lobster is a byte-for-byte copy of src/leak-check.js and src/engine.js
// (npm run sync:leak-check). Deno maps `lobster-vis/` in game-api/deno.json; Node uses this package's dependency.
import { allocationProfile, checkLeakFix, checkLeakLevel, referenceResult, type LeakCheck, type ProgramResult } from "../lobster/leak-check.js";

// Memory Leak Fix-It: the student edits a leaking program; the server runs it in Lobster.
export const MAX_PROGRAM = 12_000; // Matches the engine's source limit.
const SOURCE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export const isProgram = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= MAX_PROGRAM && !SOURCE_CONTROL.test(value);

// Running the reference or starter costs as much as grading; published levels reuse a few results.
const references = new Map<string, ProgramResult>();
const starters = new Map<string, string[]>();
function cached<T>(cache: Map<string, T>, program: string, run: (program: string) => T): T {
  let result = cache.get(program);
  if (result === undefined) {
    try { result = run(program); } catch { configurationError(); }
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(program, result);
  }
  return result;
}

export function gradeLeakFix(config: unknown, solution: unknown, answer: unknown): Grade<LeakFixFeedback> {
  if (!isRecord(config) || config.kind !== "leak-fix" || !isProgram(config.code) ||
      !isRecord(solution) || !hasOnlyKeys(solution, ["code"]) || !isProgram(solution.code)) configurationError();
  if (!isRecord(answer) || !hasOnlyKeys(answer, ["code"]) || !isProgram(answer.code)) {
    badAnswer(`Provide code as the full program, 1 to ${MAX_PROGRAM} characters; extra fields are not accepted.`);
  }
  const expected = cached(references, solution.code, (program) => referenceResult(program));
  // The allocations a fix must keep come from the public starter (config.code), not the private fix.
  const original = cached(starters, config.code, (program) => allocationProfile(program));
  // The engine's step, object, size, output, and time limits bound the work for any submitted program.
  // Anything else that stops the checker is still the answer's problem, reported as a 422, not a crash.
  let check: LeakCheck;
  try { check = checkLeakFix(answer.code, expected, original); }
  catch { badAnswer("The program could not be checked within the server's limits. Simplify it and try again."); }
  return {
    correct: check.passed,
    score: check.passed ? 100 : 0,
    feedback: { kind: "leak-fix", status: check.status, message: check.message, leaks: check.leaks.map(({ type, size, line }) => ({ type, size, line })) },
  };
}

/** Problems with an instructor's level: the starter must leak, and the solution must pass and keep the starter's allocations. */
export function leakLevelProblems(starter: string, solution: string): string[] {
  return checkLeakLevel(starter, solution).problems;
}

export const leakFixGrader: GameGrader = { key: "leak-fix", grade: gradeLeakFix };
