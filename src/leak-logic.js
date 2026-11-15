// Memory Leak Fix-It rules that need no DOM: exercise lists, progress keys, and the fix diff.
import { createLocalLevelStore, createRemoteLevelStore, MEMORY_LEAKS } from './level-store.js';

export const LEAKS_GAME_ID = MEMORY_LEAKS;
const PROGRESS_PREFIX = 'memory-leaks.completed.v1';

/** Same per-account suffix as Memory Mapper's key, so each account and guest keeps its own progress. */
export function leakProgressKey(memoryKey, memoryPrefix) {
  const key = String(memoryKey ?? '');
  return key.startsWith(memoryPrefix) ? `${PROGRESS_PREFIX}${key.slice(memoryPrefix.length)}` : PROGRESS_PREFIX;
}

/** Stored progress is a list of exercise IDs. Unknown IDs are kept: published levels load later. */
export function parseLeakProgress(raw) {
  try {
    const list = JSON.parse(raw);
    return new Set(Array.isArray(list) ? list.filter(id => typeof id === 'string') : []);
  } catch { return new Set(); }
}

export const builtInExercises = content => content.exercises.map(exercise => ({
  id: exercise.id, levelId: exercise.levelId, version: content.version, title: exercise.title, prompt: exercise.prompt,
  code: exercise.code, solution: exercise.solution
}));

/**
 * A published level as an exercise. A level from the server has no solution (the server grades
 * it); one published in this browser keeps its solution, since nothing else can grade it.
 */
export function publishedExercise(level) {
  const config = level.public_config ?? level;
  return { id: level.id, levelId: level.public_config ? level.id : null, version: level.version, title: config.title, prompt: config.prompt,
    code: config.code, solution: typeof config.solution === 'string' ? config.solution : null };
}

/** Exercise IDs the server records as completed, for the version this browser shows. */
export function completedFromServer(progress, exercises) {
  const ids = new Set();
  for (const row of Array.isArray(progress) ? progress : []) {
    const exercise = exercises.find(item => item.levelId && item.levelId === row?.levelId && item.version === row.levelVersion);
    if (exercise && row.completed === true) ids.add(exercise.id);
  }
  return ids;
}

/** The next unfinished exercise after `current`, wrapping around; -1 when all are done. */
export function nextExerciseIndex(exercises, done, current) {
  for (let step = 1; step <= exercises.length; step++) {
    const index = (current + step) % exercises.length;
    if (!exercises[index].preview && !done.has(exercises[index].id)) return index;
  }
  return -1;
}

/** Indexes of the solution's lines that the starter does not have (a longest-common-subsequence diff). */
export function addedLineIndexes(starter, solution) {
  const a = starter.split('\n'), b = solution.split('\n');
  const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const added = new Set();
  let i = 0, j = 0;
  while (j < b.length) {
    if (i < a.length && a[i] === b[j]) { i++; j++; }
    else if (i < a.length && table[i + 1][j] >= table[i][j + 1]) i++;
    else added.add(j++);
  }
  return added;
}

/**
 * The instructor routes for this game, through a createGameClient instance (src/game-api.js).
 * The catalog also lists the built-in exercises, which `builtIn` (their level IDs) leaves out.
 */
export function leakLevelApi(client, builtIn = new Set()) {
  return {
    instructorLevels: async () => (await client.instructor('/instructor/levels')).levels,
    saveLevel: async ({ id, title, prompt, code, solution }) =>
      (await client.instructor(id ? `/instructor/levels/${id}/draft` : '/instructor/levels', { gameId: LEAKS_GAME_ID, title, prompt, code, solution })).level,
    publishLevel: async id => (await client.instructor(`/instructor/levels/${id}/publish`, {})).level,
    retireLevel: async id => (await client.instructor(`/instructor/levels/${id}/retire`, {})).level,
    loadLevels: async () => (await client.loadLevels()).filter(level => level?.public_config?.kind === 'leak-fix' && !builtIn.has(level.id))
  };
}

/** Online, levels go through the backend; offline (and in the portable build), this browser. */
export const createLeakLevelStore = (client, storage, builtIn) => client.online
  ? createRemoteLevelStore(leakLevelApi(client, builtIn), LEAKS_GAME_ID) : createLocalLevelStore(storage, LEAKS_GAME_ID);
