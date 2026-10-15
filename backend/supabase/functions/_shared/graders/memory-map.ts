import type { CellFeedback, GameGrader, Grade, MemoryFeedback } from "../contracts.ts";
import { badAnswer, configurationError } from "../errors.ts";
import { hasOnlyKeys, isRecord } from "../validation.ts";

interface Slot { id: string; label: string; valueType: "int" | "address" }
interface Scalar { kind: "int" | "address"; value: bigint }

function scalar(value: unknown): Scalar | null {
  if (typeof value !== "string" || value.length > 32) return null;
  if (/^0x[0-9a-f]{1,16}$/i.test(value)) return { kind: "address", value: BigInt(value) };
  if (/^-?\d{1,10}$/.test(value)) {
    const integer = BigInt(value);
    if (integer >= -2_147_483_648n && integer <= 2_147_483_647n) return { kind: "int", value: integer };
  }
  return null;
}

function specification(config: unknown, solution: unknown): { slots: Slot[]; expected: Map<string, Scalar> } {
  if (!isRecord(config) || config.schemaVersion !== 1 || !Array.isArray(config.slots) ||
      config.slots.length === 0 || config.slots.length > 128 ||
      !isRecord(solution) || solution.schemaVersion !== 1 || !Array.isArray(solution.expected)) configurationError();
  const slots: Slot[] = [];
  const ids = new Set<string>();
  for (const item of config.slots) {
    if (!isRecord(item) || typeof item.id !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(item.id) ||
        ids.has(item.id) || typeof item.label !== "string" || item.label.length > 80 ||
        (item.valueType !== "int" && item.valueType !== "address")) configurationError();
    ids.add(item.id);
    slots.push({ id: item.id, label: item.label, valueType: item.valueType });
  }
  const expected = new Map<string, Scalar>();
  for (const entry of solution.expected) {
    if (!isRecord(entry) || typeof entry.slotId !== "string" || !ids.has(entry.slotId) || expected.has(entry.slotId)) configurationError();
    const value = scalar(entry.value);
    if (!value || slots.find((slot) => slot.id === entry.slotId)?.valueType !== value.kind) configurationError();
    expected.set(entry.slotId, value);
  }
  if (expected.size !== slots.length) configurationError();
  return { slots, expected };
}

export function gradeMemoryMap(config: unknown, solution: unknown, answer: unknown): Grade<MemoryFeedback> {
  const { slots, expected } = specification(config, solution);
  if (!isRecord(answer) || !hasOnlyKeys(answer, ["placements"]) || !Array.isArray(answer.placements) ||
      answer.placements.length > slots.length) badAnswer("Provide a placements array with at most one entry per cell.");
  const placed = new Map<string, Scalar>();
  for (const entry of answer.placements) {
    if (!isRecord(entry) || !hasOnlyKeys(entry, ["slotId", "value"]) || Object.keys(entry).length !== 2 ||
        typeof entry.slotId !== "string" || !expected.has(entry.slotId) || placed.has(entry.slotId)) {
      badAnswer("Each placement must identify one known cell exactly once.");
    }
    const value = scalar(entry.value);
    if (!value) badAnswer("Values must be signed 32-bit integer strings or hexadecimal address strings of up to 64 bits.");
    // Values are not unique: aliases and equal-valued integers are valid.
    placed.set(entry.slotId, value);
  }
  const cells: CellFeedback[] = slots.map((slot) => {
    const actual = placed.get(slot.id), wanted = expected.get(slot.id)!;
    if (!actual) return { slotId: slot.id, status: "missing", message: `Place a value in ${slot.label}.` };
    if (actual.kind !== slot.valueType) return { slotId: slot.id, status: "wrong_type", message: `${slot.label} stores ${slot.valueType === "address" ? "an address" : "an integer"}.` };
    if (actual.value === wanted.value) return { slotId: slot.id, status: "correct", message: "Correct." };
    return { slotId: slot.id, status: "misplaced", message: `Recheck the value stored in ${slot.label} at this checkpoint.` };
  });
  const correctCount = cells.filter((cell) => cell.status === "correct").length;
  return {
    correct: correctCount === slots.length,
    score: Math.round(correctCount / slots.length * 100),
    feedback: { kind: "memory-map", correctCount, totalCount: slots.length, cells },
  };
}

export const memoryMapGrader: GameGrader = { key: "memory-map", grade: gradeMemoryMap };
