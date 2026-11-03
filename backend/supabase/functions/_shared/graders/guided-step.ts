import type { GameGrader, Grade, GuidedStepFeedback, GuidedStepStatus } from "../contracts.ts";
import { badAnswer, configurationError } from "../errors.ts";
import { hasOnlyKeys, isRecord } from "../validation.ts";

export const MAX_GUIDED_STEPS = 64; // Keeps round(100 * k / n) below 100 for every non-final step.
const MAX_CHOICES = 16;
const LESSON_ID = /^[a-z][a-z0-9-]{0,56}$/;
// Destination IDs such as stack, heap:0, frame:main, object:main:numberPtr.
export const TARGET_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_:.[\]-]{0,127}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

// Defaults match the frontend's local wording and never name the expected piece or destination.
export const DEFAULT_MESSAGES: Record<GuidedStepStatus, string> = {
  correct: "Correct.",
  wrong_choice: "That piece does not match the highlighted line. Compare its effect with the code.",
  wrong_target: "This piece does not change that destination. Compare the code with the memory diagram.",
  unknown_choice: "That piece is not one of the choices for this step. Choose one of the listed pieces.",
};

interface Step { choice: string; target: string; choices: string[]; errors: Map<number, string>; targetError: string | undefined }

function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= max && !CONTROL.test(value);
}

function parseStep(value: unknown): Step {
  if (!isRecord(value) || !hasOnlyKeys(value, ["line", "choice", "target", "errors", "choices", "hint", "targetError"]) ||
      !Number.isSafeInteger(value.line) || (value.line as number) < 1 || (value.line as number) > 10_000 ||
      !Array.isArray(value.choices) || value.choices.length < 2 || value.choices.length > MAX_CHOICES ||
      !value.choices.every((choice) => text(choice, 120)) || new Set(value.choices).size !== value.choices.length ||
      value.choice !== value.choices[0] || typeof value.target !== "string" || !TARGET_PATTERN.test(value.target) ||
      typeof value.hint !== "string" || value.hint.length > 1000 || !isRecord(value.errors) ||
      (value.targetError !== undefined && !text(value.targetError, 500))) configurationError();
  const choices = value.choices as string[];
  const errors = new Map<number, string>();
  for (const [key, message] of Object.entries(value.errors)) {
    // Index 0 is the correct choice, so it cannot carry an error message.
    if (!/^[1-9]\d?$/.test(key) || Number(key) >= choices.length || !text(message, 500)) configurationError();
    errors.set(Number(key), message);
  }
  return { choice: value.choice as string, target: value.target, choices, errors, targetError: value.targetError as string | undefined };
}

function specification(config: unknown, solution: unknown): Step[] {
  if (!isRecord(config) || !hasOnlyKeys(config, ["kind", "lessonId", "title", "stepCount", "lesson"]) || config.kind !== "guided-step" ||
      typeof config.lessonId !== "string" || !LESSON_ID.test(config.lessonId) || !text(config.title, 120) ||
      !Number.isSafeInteger(config.stepCount) || (config.stepCount as number) < 1 || (config.stepCount as number) > MAX_GUIDED_STEPS ||
      !isRecord(solution) || !hasOnlyKeys(solution, ["steps"]) || !Array.isArray(solution.steps) ||
      solution.steps.length !== config.stepCount) configurationError();
  return (solution.steps as unknown[]).map(parseStep);
}

export function gradeGuidedStep(config: unknown, solution: unknown, answer: unknown): Grade<GuidedStepFeedback> {
  const steps = specification(config, solution);
  if (!isRecord(answer) || !hasOnlyKeys(answer, ["stepIndex", "choice", "target"]) || Object.keys(answer).length !== 3) {
    badAnswer("Provide stepIndex, choice, and target; extra fields are not accepted.");
  }
  const { stepIndex, choice, target } = answer;
  if (!Number.isSafeInteger(stepIndex) || (stepIndex as number) < 0 || (stepIndex as number) >= steps.length) {
    badAnswer(`stepIndex must be an integer from 0 to ${steps.length - 1}.`);
  }
  if (!text(choice, 120)) badAnswer("choice must be a piece label of 1 to 120 characters.");
  if (typeof target !== "string" || !TARGET_PATTERN.test(target)) badAnswer("target must be a destination ID of up to 128 characters.");

  const index = stepIndex as number, step = steps[index]!;
  const offered = step.choices.indexOf(choice);
  let status: GuidedStepStatus;
  let message: string;
  // Same precedence as the frontend: the operation is checked before its destination.
  if (offered === -1) { status = "unknown_choice"; message = DEFAULT_MESSAGES.unknown_choice; }
  else if (offered !== 0) { status = "wrong_choice"; message = step.errors.get(offered) ?? DEFAULT_MESSAGES.wrong_choice; }
  else if (target !== step.target) { status = "wrong_target"; message = step.targetError ?? DEFAULT_MESSAGES.wrong_target; }
  else { status = "correct"; message = DEFAULT_MESSAGES.correct; }
  const correct = status === "correct";
  return {
    correct,
    // Score is the furthest step reached; only the final correct step reaches 100 and completes the lesson.
    score: correct ? Math.round(100 * (index + 1) / steps.length) : 0,
    feedback: { kind: "guided-step", stepIndex: index, stepCount: steps.length, status, message },
  };
}

export const guidedStepGrader: GameGrader = { key: "guided-step", grade: gradeGuidedStep };
