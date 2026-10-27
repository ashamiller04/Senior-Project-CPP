import type { GameGrader } from "./contracts.ts";
import { guidedStepGrader } from "./graders/guided-step.ts";
import { memoryMapGrader } from "./graders/memory-map.ts";

export function createGraderRegistry(additional: readonly GameGrader[] = []): ReadonlyMap<string, GameGrader> {
  const registry = new Map<string, GameGrader>();
  for (const grader of [memoryMapGrader, guidedStepGrader, ...additional]) {
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(grader.key) || registry.has(grader.key)) throw new Error("Grader keys must be valid and unique.");
    registry.set(grader.key, grader);
  }
  return registry;
}
