// Where instructor levels live. The authoring screens talk only to this interface,
// so they behave the same offline (this browser) and online (the backend).
const KEY = 'memory-mapper.levels.v1';
export const MEMORY_MAP = 'memory-map';
export const MEMORY_LEAKS = 'memory-leaks';
// Levels saved before levels had a game are Memory Mapper levels.
const gameOf = level => level?.gameId ?? MEMORY_MAP;

// Only what a student's game needs is stored; generator bookkeeping stays out.
export function publishableLesson(lesson) {
  const { id, title, navTitle, objective, fileName, source, transfer, answer, engine } = lesson;
  return { id, title, navTitle, objective, fileName, source, transfer, answer, engine, generated: true,
    steps: lesson.steps.map(({ line, prompt, choices, target, when, hint, explanation, errors, targetError }) => ({ line, prompt, choices, target, when, hint, explanation, errors, targetError })) };
}

/**
 * A Memory Leak Fix-It level in the editor's words. Both stores keep the server's shape:
 * the starter in `lesson`, the reference fix in `authoring`.
 */
export const leakLevelFields = level => ({ prompt: level?.lesson?.prompt ?? '', code: level?.lesson?.code ?? '', solution: level?.authoring?.solution ?? '' });

export function createLocalLevelStore(storage = globalThis.localStorage, gameId = MEMORY_MAP) {
  const read = () => {
    try { const saved = JSON.parse(storage.getItem(KEY)); return Array.isArray(saved) ? saved : []; } catch { return []; }
  };
  const write = levels => {
    try { storage.setItem(KEY, JSON.stringify(levels)); }
    catch { throw new Error('This browser would not save the level. Check that site storage is allowed.'); }
  };
  const find = (levels, id) => {
    const level = levels.find(item => item.id === id && gameOf(item) === gameId);
    if (!level) throw new Error('That level no longer exists.');
    return level;
  };
  const ours = () => read().filter(level => gameOf(level) === gameId);
  return {
    remote: false,
    gameId,
    async list() { return ours(); },
    async save({ id, ...fields }) {
      const levels = read();
      const level = id ? find(levels, id) : { id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, gameId, status: 'draft', version: 0, published: null };
      const content = gameId === MEMORY_LEAKS
        ? { title: fields.title, objective: '', lesson: { kind: 'leak-fix', title: fields.title, prompt: fields.prompt, code: fields.code }, authoring: { solution: fields.solution } }
        : { title: fields.title, objective: fields.objective, lesson: { ...fields.lesson, id: level.id }, authoring: fields.authoring };
      Object.assign(level, content, { status: 'draft', version: level.version + 1 });
      if (!id) levels.push(level);
      write(levels);
      return level;
    },
    async publish(id) {
      const levels = read(), level = find(levels, id);
      // Offline, this browser grades the level itself, so its published copy keeps the fix.
      Object.assign(level, { status: 'published', published: gameId === MEMORY_LEAKS ? { ...level.lesson, solution: level.authoring.solution } : level.lesson });
      write(levels);
      return level;
    },
    async retire(id) {
      const levels = read(), level = find(levels, id);
      Object.assign(level, { status: 'retired', published: null });
      write(levels);
      return level;
    },
    /** Levels students can play from this browser. */
    async playable() { return ours().filter(level => level.published).map(level => ({ ...level.published, id: level.id, version: level.version })); }
  };
}

/** `api` provides instructorLevels, saveLevel, publishLevel, retireLevel, and loadLevels for one game. */
export function createRemoteLevelStore(api, gameId = MEMORY_MAP) {
  return {
    remote: true,
    gameId,
    list: async () => (await api.instructorLevels()).filter(level => gameOf(level) === gameId),
    save: level => api.saveLevel(level),
    publish: id => api.publishLevel(id),
    retire: id => api.retireLevel(id),
    playable: () => api.loadLevels()
  };
}
