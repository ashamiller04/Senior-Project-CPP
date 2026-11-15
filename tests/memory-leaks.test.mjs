import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addedLineIndexes, builtInExercises, completedFromServer, createLeakLevelStore, leakLevelApi, leakProgressKey, nextExerciseIndex, parseLeakProgress, publishedExercise } from '../src/leak-logic.js';
import { createLocalLevelStore, leakLevelFields } from '../src/level-store.js';
import { leakLevelProblems } from '../src/leak-author.js';

const content = JSON.parse(readFileSync(new URL('../content/memory-leaks.json', import.meta.url), 'utf8'));
const memoryStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), data };
};

test('the highlighted lines of each possible fix are exactly the original addedLines', () => {
  for (const exercise of content.exercises) {
    const lines = exercise.solution.split('\n');
    assert.deepEqual([...addedLineIndexes(exercise.code, exercise.solution)].map(index => lines[index]), exercise.addedLines, exercise.id);
  }
  assert.deepEqual([...addedLineIndexes('a\nb', 'a\nb')], []);
  assert.deepEqual([...addedLineIndexes('a\nc', 'x\na\nb\nc\ny')], [0, 2, 4]);
});

test('progress is kept per account, separately from Memory Mapper', () => {
  assert.equal(leakProgressKey('memory-mapper.completed.v2', 'memory-mapper.completed.v2'), 'memory-leaks.completed.v1');
  assert.equal(leakProgressKey('memory-mapper.completed.v2:a@ufl.edu', 'memory-mapper.completed.v2'), 'memory-leaks.completed.v1:a@ufl.edu');
  assert.deepEqual([...parseLeakProgress('["array", 3, "local-x"]')], ['array', 'local-x']);
  assert.deepEqual([...parseLeakProgress('nope')], []);
});

test('exercises: built-ins first, then published levels; server progress counts only for the shown version', () => {
  const builtIn = builtInExercises(content);
  assert.deepEqual(builtIn.map(item => item.levelId), content.exercises.map(item => item.levelId));
  const remote = publishedExercise({ id: 'memory-leaks-x-1', version: 2, public_config: { kind: 'leak-fix', title: 'X', prompt: 'P', code: 'int main() {}' } });
  assert.deepEqual(remote, { id: 'memory-leaks-x-1', levelId: 'memory-leaks-x-1', version: 2, title: 'X', prompt: 'P', code: 'int main() {}', solution: null });
  const local = publishedExercise({ id: 'local-1', version: 1, kind: 'leak-fix', title: 'L', prompt: 'P', code: 'a', solution: 'b' });
  assert.deepEqual([local.levelId, local.solution], [null, 'b']);
  const all = [...builtIn, remote];
  const done = completedFromServer([{ levelId: 'memory-leaks-array', levelVersion: 1, completed: true }, { levelId: 'memory-leaks-x-1', levelVersion: 1, completed: true }, { levelId: 'memory-leaks-score', levelVersion: 1, completed: false }], all);
  assert.deepEqual([...done], ['array']);
  assert.equal(nextExerciseIndex(all, new Set(['record']), 1), 3);
  assert.equal(nextExerciseIndex([{ id: 'a' }, { id: 'p', preview: true }], new Set(['a']), 0), -1);
});

test('the browser store keeps each game\'s levels apart; older saved levels belong to Memory Mapper', async () => {
  const storage = memoryStorage({ 'memory-mapper.levels.v1': JSON.stringify([{ id: 'old', title: 'Old', status: 'published', version: 1, lesson: { id: 'old', steps: [] }, published: { id: 'old', steps: [] } }]) });
  const leaks = createLeakLevelStore({ online: false }, storage);
  const mapper = createLocalLevelStore(storage);
  const saved = await leaks.save({ title: 'Lost total', prompt: 'Free it.', code: 'int main() {}', solution: 'int main() { return 0; }' });
  assert.deepEqual([saved.gameId, saved.status, saved.version], ['memory-leaks', 'draft', 1]);
  assert.deepEqual(leakLevelFields(saved), { prompt: 'Free it.', code: 'int main() {}', solution: 'int main() { return 0; }' });
  assert.deepEqual((await leaks.list()).map(level => level.id), [saved.id]);
  assert.deepEqual((await mapper.list()).map(level => level.id), ['old']);
  assert.deepEqual(await leaks.playable(), []);
  await leaks.publish(saved.id);
  const [playable] = await leaks.playable();
  assert.deepEqual([playable.id, playable.title, playable.solution, playable.version], [saved.id, 'Lost total', 'int main() { return 0; }', 1]);
  assert.deepEqual((await mapper.playable()).map(level => level.id), ['old']);
  await assert.rejects(mapper.publish(saved.id), /no longer exists/);
  await leaks.retire(saved.id);
  assert.deepEqual(await leaks.playable(), []);
});

test('online, leak levels use the instructor routes with the leak level body', async () => {
  const calls = [];
  const client = {
    online: true,
    instructor: async (path, body) => { calls.push([path, body]); return path === '/instructor/levels' && !body ? { levels: [{ id: 'g', gameId: 'memory-map' }, { id: 'm', gameId: 'memory-leaks' }] } : { level: { id: 'm' } }; },
    loadLevels: async () => [{ id: 'memory-leaks-array', public_config: { kind: 'leak-fix' } }, { id: 'memory-leaks-mine', public_config: { kind: 'leak-fix' } }]
  };
  const store = createLeakLevelStore(client, undefined, new Set(['memory-leaks-array']));
  assert.equal(store.remote, true);
  assert.deepEqual((await store.list()).map(level => level.id), ['m']);
  await store.save({ title: 'T', prompt: 'P', code: 'c', solution: 's' });
  await store.save({ id: 'm', title: 'T', prompt: 'P', code: 'c', solution: 's' });
  await store.publish('m'); await store.retire('m');
  assert.deepEqual(calls.slice(1).map(([path]) => path), ['/instructor/levels', '/instructor/levels/m/draft', '/instructor/levels/m/publish', '/instructor/levels/m/retire']);
  assert.deepEqual(calls[1][1], { gameId: 'memory-leaks', title: 'T', prompt: 'P', code: 'c', solution: 's' });
  assert.deepEqual((await store.playable()).map(level => level.id), ['memory-leaks-mine']);
  assert.deepEqual((await leakLevelApi(client).loadLevels()).length, 2);
});

test('a leak level needs a title and a prompt before saving', () => {
  assert.deepEqual(leakLevelProblems({ title: ' ', prompt: '' }), ['Give the level a title.', 'Write a prompt that tells students what to fix.']);
  assert.deepEqual(leakLevelProblems({ title: 'T', prompt: 'P' }), []);
});
