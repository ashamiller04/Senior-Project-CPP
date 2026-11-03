import test from "node:test";
import assert from "node:assert/strict";
import { gradeMemoryMap } from "../supabase/functions/_shared/graders/memory-map.ts";
import { ApiError } from "../supabase/functions/_shared/errors.ts";
import { createGraderRegistry } from "../supabase/functions/_shared/registry.ts";
import { config, solution, submission } from "./helpers.ts";

const grade = (placements: unknown) => gradeMemoryMap(config, solution, { placements });
const invalid = (fn: () => unknown, status = 422) => assert.throws(fn, (error: unknown) => error instanceof ApiError && error.status === status);

test("the supplied memory exercise is fully correct, including both pointer addresses", () => {
  const result = gradeMemoryMap(config, solution, submission().answer);
  assert.equal(result.correct, true); assert.equal(result.score, 100);
  assert.equal(result.feedback.correctCount, 6);
  assert.deepEqual(result.feedback.cells.map((cell) => cell.status), Array(6).fill("correct"));
});

test("partial, wrong-type, and misplaced answers remain distinguishable", () => {
  const result = grade([{ slotId: "x", value: "10" }, { slotId: "ptr", value: "5" }, { slotId: "arr0", value: "10" }]);
  assert.equal(result.correct, false); assert.equal(result.score, 17);
  assert.deepEqual(result.feedback.cells.map((cell) => cell.status), ["misplaced", "wrong_type", "missing", "correct", "missing", "missing"]);
  assert(!JSON.stringify(result).includes('"expected"'));
  assert.equal(grade([]).score, 0);
  assert.equal(grade([{ slotId: "x", value: "0x1000" }]).feedback.cells[0]!.status, "wrong_type");
});

test("hexadecimal case/leading zeros and integer leading zeros compare numerically", () => {
  const placements = solution.expected.map((entry) => ({ ...entry }));
  placements[0]!.value = "0005"; placements[1]!.value = "0X00001000";
  assert.equal(grade(placements).score, 100);
});

test("different pointer objects can contain the same address; equal integers are independent", () => {
  const copyConfig = { schemaVersion: 1, slots: [
    { id: "ptr", label: "ptr", valueType: "address" }, { id: "copy", label: "copy", valueType: "address" },
    { id: "x", label: "x", valueType: "int" }, { id: "y", label: "y", valueType: "int" },
  ] };
  const expected = [{ slotId: "ptr", value: "0x1000" }, { slotId: "copy", value: "0x1000" }, { slotId: "x", value: "5" }, { slotId: "y", value: "5" }];
  assert.equal(gradeMemoryMap(copyConfig, { schemaVersion: 1, expected }, { placements: expected }).score, 100);
});

test("32-bit signed integers and 64-bit addresses are bounded without number precision loss", () => {
  const c = { schemaVersion: 1, slots: [{ id: "min", label: "min", valueType: "int" }, { id: "max", label: "max", valueType: "int" }, { id: "p", label: "p", valueType: "address" }] };
  const expected = [{ slotId: "min", value: "-2147483648" }, { slotId: "max", value: "2147483647" }, { slotId: "p", value: "0xffffffffffffffff" }];
  assert.equal(gradeMemoryMap(c, { schemaVersion: 1, expected }, { placements: expected }).score, 100);
  for (const value of ["2147483648", "-2147483649", "0x10000000000000000", "1.5", "Infinity", " 5", "", "a".repeat(33), 5, null]) {
    invalid(() => grade([{ slotId: "x", value }]));
  }
});

test("unknown/duplicate slots and forged fields are rejected, while omitted slots are missing", () => {
  for (const placements of [
    [{ slotId: "__proto__", value: "5" }], [{ slotId: "x", value: "5" }, { slotId: "x", value: "5" }],
    [{ slotId: "x", value: "5", correct: true }], [{ slotId: "x" }], [null], Array(7).fill({ slotId: "x", value: "5" }),
  ]) invalid(() => grade(placements));
  for (const answer of [null, [], { placements: null }, { placements: [], score: 100 }]) invalid(() => gradeMemoryMap(config, solution, answer));
});

test("invalid authored definitions are server configuration errors, never student failures", () => {
  for (const c of [null, { schemaVersion: 2 }, { schemaVersion: 1, slots: [] }, { schemaVersion: 1, slots: Array(129).fill({}) },
    { schemaVersion: 1, slots: [{ id: "bad id", label: "x", valueType: "int" }] },
    { schemaVersion: 1, slots: [{ id: "x", label: "x", valueType: "int" }, { id: "x", label: "x", valueType: "int" }] },
    { schemaVersion: 1, slots: [{ id: "x", label: 7, valueType: "int" }] },
    { schemaVersion: 1, slots: [{ id: "x", label: "x", valueType: "unknown" }] },
  ]) invalid(() => gradeMemoryMap(c, solution, { placements: [] }), 500);
  for (const s of [null, { schemaVersion: 1, expected: [] }, { schemaVersion: 1, expected: [null] },
    { schemaVersion: 1, expected: [{ slotId: "x", value: "bogus" }] },
    { schemaVersion: 1, expected: [{ slotId: "ptr", value: "5" }] },
    { schemaVersion: 1, expected: [solution.expected[0], solution.expected[0]] },
  ]) invalid(() => gradeMemoryMap(config, s, { placements: [] }), 500);
});

test("the authored allocation is contiguous and embeds its cells in a larger memory window", () => {
  const slots = config.slots as { id: string; address: string; byteSize: number }[];
  const elements = slots.filter((slot) => /^arr\d$/.test(slot.id));
  assert.deepEqual(elements.map((slot) => slot.address), ["0x2000", "0x2004", "0x2008"]);
  assert.equal(elements.reduce((sum, slot) => sum + slot.byteSize, 0), 12);
  assert.equal(BigInt(elements[2]!.address) + BigInt(elements[2]!.byteSize), 0x200cn);
  assert.deepEqual(config.engine, { name: "authored-fixture", version: "1" });
  const tiles = config.valueTiles as { id: string }[];
  assert.equal(new Set(tiles.map((tile) => tile.id)).size, tiles.length);
});

test("the registry accepts future graders without inventing their answer format", () => {
  const future = { key: "future-game", grade: () => grade([]) };
  assert.equal(createGraderRegistry([future]).get("future-game"), future);
  assert.equal(createGraderRegistry().has("game-2"), false);
  assert.throws(() => createGraderRegistry([{ ...future, key: "memory-map" }]));
  assert.throws(() => createGraderRegistry([{ ...future, key: "Bad Key" }]));
});
