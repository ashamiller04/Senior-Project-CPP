import { ApiError } from "./errors.ts";
import { gradeGuidedStep, MAX_GUIDED_STEPS, TARGET_PATTERN } from "./graders/guided-step.ts";
import { isProgram, leakLevelProblems, MAX_PROGRAM } from "./graders/leak-fix.ts";
import { hasOnlyKeys, ID_PATTERN, isRecord } from "./validation.ts";

// Memory Mapper levels are generated in the browser from the engine's steps. The server checks
// their structure and limits, and proves the grader accepts the result. Memory Leak Fix-It levels
// are run here in the same engine: the starter must leak and the solution must pass.
export const MAX_LEVEL_REQUEST_BYTES = 262_144;
const MAX_SOURCE = 12_000; // Matches the frontend engine's source limit.
const MAX_AUTHORING = 65_536;
const CONTROL = /[\u0000-\u001f\u007f]/;
const SOURCE_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;

/** Games that accept instructor levels, and the grader each one's levels need. */
export const AUTHORED_GAMES: ReadonlyMap<string, string> = new Map([["memory-map", "guided-step"], ["memory-leaks", "leak-fix"]]);

export interface GuidedLevelDefinition {
  gameId: string;
  title: string;
  lesson: Record<string, unknown>;
  authoring: Record<string, unknown>;
}
export interface LeakLevelDefinition {
  gameId: "memory-leaks";
  title: string;
  prompt: string;
  code: string;
  solution: string;
}
export type LevelDefinition = GuidedLevelDefinition | LeakLevelDefinition;
const isLeakLevel = (definition: LevelDefinition): definition is LeakLevelDefinition => definition.gameId === "memory-leaks";

function invalid(message: string): never {
  throw new ApiError(422, "INVALID_LEVEL", message);
}

function text(value: unknown, max: number, label: string, required = true): string {
  if (typeof value !== "string" || (required && !value.trim()) || value.length > max || CONTROL.test(value)) {
    invalid(`${label} must be ${required ? "1 to " : "up to "}${max} characters of plain text.`);
  }
  return value;
}

function parseStep(value: unknown, index: number, lineCount: number): Record<string, unknown> {
  const where = `Step ${index + 1}`;
  const keys = ["line", "prompt", "choices", "target", "when", "hint", "explanation", "errors", "targetError"];
  if (!isRecord(value) || !hasOnlyKeys(value, keys)) invalid(`${where} has an unexpected shape.`);
  if (!Number.isSafeInteger(value.line) || (value.line as number) < 1 || (value.line as number) > lineCount) invalid(`${where} refers to a line outside the program.`);
  if (!Array.isArray(value.choices) || value.choices.length < 2 || value.choices.length > 16) invalid(`${where} needs 2 to 16 cards.`);
  const choices = value.choices.map((choice, position) => text(choice, 120, `${where} card ${position + 1}`));
  if (new Set(choices).size !== choices.length) invalid(`${where} has two cards with the same text.`);
  if (typeof value.target !== "string" || !TARGET_PATTERN.test(value.target)) invalid(`${where} has an invalid destination.`);
  // Generated levels name an exact engine step; other checkpoint forms are not accepted from clients.
  if (!isRecord(value.when) || !hasOnlyKeys(value.when, ["step"]) || !Number.isSafeInteger(value.when.step) || (value.when.step as number) < 0) invalid(`${where} has an invalid checkpoint.`);
  if (!isRecord(value.errors)) invalid(`${where} is missing its feedback messages.`);
  const errors: Record<string, string> = {};
  for (let position = 1; position < choices.length; position++) {
    errors[position] = text(value.errors[String(position)], 500, `${where} feedback for card ${position + 1}`);
  }
  if (Object.keys(value.errors).length !== choices.length - 1) invalid(`${where} has feedback for a card that does not exist.`);
  return {
    line: value.line, prompt: text(value.prompt, 200, `${where} prompt`), choices, target: value.target,
    when: { step: value.when.step }, hint: text(value.hint, 1000, `${where} hint`),
    explanation: text(value.explanation, 1000, `${where} explanation`), errors,
    targetError: text(value.targetError, 500, `${where} destination feedback`),
  };
}

function parseLeakLevel(body: Record<string, unknown>): LeakLevelDefinition {
  if (!hasOnlyKeys(body, ["gameId", "title", "prompt", "code", "solution"])) invalid("Provide gameId, title, prompt, code, and solution.");
  const title = text(body.title, 120, "The title").trim();
  const prompt = text(body.prompt, 300, "The prompt").trim();
  if (!isProgram(body.code)) invalid(`The starter program must be 1 to ${MAX_PROGRAM} characters.`);
  if (!isProgram(body.solution)) invalid(`The solution must be 1 to ${MAX_PROGRAM} characters.`);
  return { gameId: "memory-leaks", title, prompt, code: body.code, solution: body.solution };
}

export function parseLevelDefinition(body: unknown): LevelDefinition {
  if (isRecord(body) && body.gameId === "memory-leaks") return parseLeakLevel(body);
  if (!isRecord(body) || !hasOnlyKeys(body, ["gameId", "title", "objective", "lesson", "authoring"])) invalid("Provide gameId, title, objective, lesson, and authoring.");
  if (typeof body.gameId !== "string" || !ID_PATTERN.test(body.gameId)) invalid("gameId is invalid.");
  const title = text(body.title, 120, "The title").trim();
  const objective = text(body.objective ?? "", 300, "The objective", false).trim();
  const raw = body.lesson;
  if (!isRecord(raw) || !hasOnlyKeys(raw, ["id", "title", "navTitle", "objective", "fileName", "source", "steps", "transfer", "answer", "engine", "generated"])) invalid("The level has an unexpected shape.");
  if (typeof raw.source !== "string" || !raw.source.trim() || raw.source.length > MAX_SOURCE || SOURCE_CONTROL.test(raw.source)) invalid(`The program must be 1 to ${MAX_SOURCE} characters.`);
  if (!Array.isArray(raw.steps) || raw.steps.length < 1 || raw.steps.length > MAX_GUIDED_STEPS) invalid(`A level needs 1 to ${MAX_GUIDED_STEPS} steps.`);
  const lineCount = raw.source.split("\n").length;
  const steps = raw.steps.map((step, index) => parseStep(step, index, lineCount));
  // The title and objective given to the API are the ones students see.
  const lesson = {
    title, navTitle: title, objective, fileName: text(raw.fileName ?? "main.cpp", 60, "The file name").trim(), source: raw.source, steps,
    transfer: text(raw.transfer, 1000, "The completion question"), answer: text(raw.answer, 1000, "The completion answer"),
    engine: text(raw.engine, 60, "The engine version"), generated: true,
  };
  const authoring = body.authoring ?? {};
  if (!isRecord(authoring) || !hasOnlyKeys(authoring, ["hidden", "edits"]) || JSON.stringify(authoring).length > MAX_AUTHORING) invalid("The editor state is invalid or too large.");
  return { gameId: body.gameId, title, lesson, authoring };
}

export function newLevelId(title: string, random: string, gameId = "memory-map"): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  const prefix = gameId === "memory-leaks" ? "memory-leaks" : "guided";
  return `${prefix}-${/^[a-z]/.test(slug) ? slug : `level${slug ? `-${slug}` : ""}`}-${random}`;
}

/**
 * What the database stores. Memory Mapper: the public lesson and the grader's private copy of its steps.
 * Memory Leak Fix-It: the starter in public, the reference fix private (and in authoring, so its author can reopen it).
 */
export function buildStoredLevel(levelId: string, definition: LevelDefinition): { publicConfig: Record<string, unknown>; solution: Record<string, unknown>; authoring: Record<string, unknown> } {
  if (isLeakLevel(definition)) {
    const problems = leakLevelProblems(definition.code, definition.solution);
    if (problems.length) invalid(problems.join(" "));
    return {
      publicConfig: { kind: "leak-fix", title: definition.title, prompt: definition.prompt, code: definition.code },
      solution: { code: definition.solution },
      authoring: { solution: definition.solution },
    };
  }
  return { ...buildGuidedLevel(levelId, definition), authoring: definition.authoring };
}

function buildGuidedLevel(levelId: string, definition: GuidedLevelDefinition) {
  const lessonId = levelId.replace(/^guided-/, "");
  const steps = definition.lesson.steps as { line: number; choices: string[]; target: string; errors: Record<string, string>; hint: string; targetError: string }[];
  const publicConfig = {
    kind: "guided-step", lessonId, title: definition.title, stepCount: steps.length,
    lesson: { ...definition.lesson, id: lessonId },
  };
  const solution = { steps: steps.map((step) => ({
    line: step.line, choice: step.choices[0], target: step.target, errors: step.errors, choices: step.choices, hint: step.hint, targetError: step.targetError,
  })) };
  // A level the grader would reject must fail here, in front of the instructor, not for a student.
  try { gradeGuidedStep(publicConfig, solution, { stepIndex: 0, choice: steps[0]!.choices[0], target: steps[0]!.target }); }
  catch { invalid("The level could not be prepared for grading."); }
  return { publicConfig, solution };
}
