import type { GameGrader, Grade, PickTargetFeedback } from "../contracts.ts";
import { badAnswer, configurationError } from "../errors.ts";
import { hasOnlyKeys, isRecord } from "../validation.ts";

// One pointer and a few candidate objects; the student picks the object at the stored address.
const TARGET_ID = /^[a-z][a-z0-9-]{0,31}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ADDRESS = /^0x[0-9A-Fa-f]{1,16}$/;
const MAX_TARGETS = 8;

interface Target { id: string; name: string; address: string }

function specification(config: unknown, solution: unknown): { pointer: { name: string; address: string }; targets: Target[]; choice: string } {
  if (!isRecord(config) || !hasOnlyKeys(config, ["kind", "pointer", "targets"]) || config.kind !== "pick-target" ||
      !isRecord(config.pointer) || !hasOnlyKeys(config.pointer, ["name", "address"]) ||
      typeof config.pointer.name !== "string" || !NAME.test(config.pointer.name) ||
      typeof config.pointer.address !== "string" || !ADDRESS.test(config.pointer.address) ||
      !Array.isArray(config.targets) || config.targets.length < 2 || config.targets.length > MAX_TARGETS ||
      !isRecord(solution) || !hasOnlyKeys(solution, ["choice"]) || typeof solution.choice !== "string") configurationError();
  const targets: Target[] = [];
  for (const item of config.targets) {
    if (!isRecord(item) || !hasOnlyKeys(item, ["id", "name", "address"]) || typeof item.id !== "string" || !TARGET_ID.test(item.id) ||
        targets.some((target) => target.id === item.id) || typeof item.name !== "string" || !NAME.test(item.name) ||
        typeof item.address !== "string" || !ADDRESS.test(item.address)) configurationError();
    targets.push({ id: item.id, name: item.name, address: item.address });
  }
  // The solution must be a listed target whose address is the one the pointer stores.
  const answer = targets.find((target) => target.id === solution.choice);
  if (!answer || BigInt(answer.address) !== BigInt(config.pointer.address)) configurationError();
  return { pointer: { name: config.pointer.name, address: config.pointer.address }, targets, choice: answer.id };
}

export function gradePickTarget(config: unknown, solution: unknown, answer: unknown): Grade<PickTargetFeedback> {
  const { pointer, targets, choice } = specification(config, solution);
  if (!isRecord(answer) || !hasOnlyKeys(answer, ["choice"]) || typeof answer.choice !== "string") {
    badAnswer("Provide choice as a string; extra fields are not accepted.");
  }
  const picked = targets.find((target) => target.id === answer.choice);
  if (!picked) badAnswer(`choice must be one of: ${targets.map((target) => target.id).join(", ")}.`);
  const correct = picked.id === choice;
  return {
    correct,
    score: correct ? 100 : 0,
    feedback: {
      kind: "pick-target", choice: picked.id, status: correct ? "correct" : "wrong_target",
      message: correct ? "Correct."
        : `&${picked.name} is ${picked.address}, but ${pointer.name} stores ${pointer.address}. Compare the address ${pointer.name} stores with each address.`,
    },
  };
}

export const pickTargetGrader: GameGrader = { key: "pick-target", grade: gradePickTarget };
