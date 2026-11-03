// Where instructor levels live. The authoring screen talks only to this interface,
// so it behaves the same offline (this browser) and online (the backend).
const KEY = 'memory-mapper.levels.v1';

// Only what a student's game needs is stored; generator bookkeeping stays out.
export function publishableLesson(lesson) {
  const { id, title, navTitle, objective, fileName, source, transfer, answer, engine } = lesson;
  return { id, title, navTitle, objective, fileName, source, transfer, answer, engine, generated: true,
    steps: lesson.steps.map(({ line, prompt, choices, target, when, hint, explanation, errors, targetError }) => ({ line, prompt, choices, target, when, hint, explanation, errors, targetError })) };
}

export function createLocalLevelStore(storage = globalThis.localStorage) {
  const read = () => {
    try { const saved = JSON.parse(storage.getItem(KEY)); return Array.isArray(saved) ? saved : []; } catch { return []; }
  };
  const write = levels => {
    try { storage.setItem(KEY, JSON.stringify(levels)); }
    catch { throw new Error('This browser would not save the level. Check that site storage is allowed.'); }
  };
  const find = (levels, id) => {
    const level = levels.find(item => item.id === id);
    if (!level) throw new Error('That level no longer exists.');
    return level;
  };
  return {
    remote: false,
    async list() { return read(); },
    async save({ id, title, objective, lesson, authoring }) {
      const levels = read();
      const level = id ? find(levels, id) : { id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, status: 'draft', version: 0, published: null };
      Object.assign(level, { title, objective, lesson: { ...lesson, id: level.id }, authoring, status: 'draft', version: level.version + 1 });
      if (!id) levels.push(level);
      write(levels);
      return level;
    },
    async publish(id) {
      const levels = read(), level = find(levels, id);
      Object.assign(level, { status: 'published', published: level.lesson });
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
    async playable() { return read().filter(level => level.published).map(level => ({ ...level.published, version: level.version })); }
  };
}

export function createRemoteLevelStore(api) {
  return {
    remote: true,
    list: () => api.instructorLevels(),
    save: ({ id, title, objective, lesson, authoring }) => api.saveLevel({ id, title, objective, lesson, authoring }),
    publish: id => api.publishLevel(id),
    retire: id => api.retireLevel(id),
    playable: () => api.loadLevels()
  };
}
