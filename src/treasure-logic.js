// Rules for Point the Way to Treasure, kept free of the DOM so they can be tested directly.
export const TREASURE_GAME_ID = 'treasure-map';
const PROGRESS_PREFIX = 'treasure-map.completed.v1';

/** Same per-account suffix as Memory Mapper's key, so each account and guest keeps its own progress. */
export function treasureProgressKey(memoryKey, memoryPrefix) {
  const key = String(memoryKey ?? '');
  return key.startsWith(memoryPrefix) ? `${PROGRESS_PREFIX}${key.slice(memoryPrefix.length)}` : PROGRESS_PREFIX;
}

export const sameAddress = (a, b) => {
  try { return BigInt(a) === BigInt(b); } catch { return false; }
};

/** Lowercase hex, as Memory Mapper shows addresses; leading zeros stay as authored. */
export const displayAddress = address => String(address ?? '').toLowerCase();

/** Offline check, matching the backend's pick-target grader. */
export function gradeChoice(problem, choiceId) {
  const chest = problem.chests.find(item => item.id === choiceId);
  if (!chest) return null;
  const correct = choiceId === problem.answer;
  const pointer = problem.map, stored = displayAddress(pointer.address);
  return {
    correct, chest,
    message: correct
      ? `${pointer.name} stores ${stored}, the address of ${chest.name}. Following the map leads to this chest.`
      : `&${chest.name} is ${displayAddress(chest.address)}, but ${pointer.name} stores ${stored}. Compare the address on the map with each chest’s address.`
  };
}

/** The next unfinished exercise after `current`, wrapping around; -1 when all are done. */
export function nextProblemIndex(problems, done, current) {
  for (let step = 1; step <= problems.length; step++) {
    const index = (current + step) % problems.length;
    if (!done.has(problems[index].id)) return index;
  }
  return -1;
}

/** Exercise IDs the server records as completed for this content version. */
export function completedFromServer(progress, problems, version) {
  const ids = new Set();
  for (const row of Array.isArray(progress) ? progress : []) {
    const problem = problems.find(item => item.levelId === row?.levelId);
    if (problem && row.completed === true && row.levelVersion === version) ids.add(problem.id);
  }
  return ids;
}

/** Stored progress is a list of exercise IDs; anything malformed is ignored. */
export function parseStoredProgress(raw, problems) {
  try {
    const list = JSON.parse(raw);
    return new Set(Array.isArray(list) ? list.filter(id => problems.some(problem => problem.id === id)) : []);
  } catch { return new Set(); }
}
