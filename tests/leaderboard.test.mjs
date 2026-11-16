import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLeaderboard, renderLeaderboard } from '../src/leaderboard.js';

const games = [{ id: 'memory-map', title: 'Memory Mapper' }, { id: 'treasure-map', title: 'Point the Way to Treasure' }];
const data = {
  games,
  entries: [
    { rank: 1, name: 'Ada', total: 5, byGame: { 'memory-map': 3, 'treasure-map': 2 }, isYou: false },
    { rank: 2, name: 'Sam', total: 1, byGame: { 'memory-map': 1 }, isYou: true }
  ],
  you: null
};
const ready = (value, options) => renderLeaderboard({ status: 'ready', data: value }, options);

test('loadLeaderboard sends the same headers as the game client to /leaderboard', async () => {
  let call;
  const result = await loadLeaderboard({ root: 'https://x.test/api/', token: 'tok', anonKey: 'anon',
    fetchImpl: async (url, options) => { call = { url, options }; return { ok: true, json: async () => data }; } });
  assert.equal(call.url, 'https://x.test/api/leaderboard');
  assert.deepEqual(call.options.headers, { apikey: 'anon', Authorization: 'Bearer tok' });
  assert.equal(result.entries.length, 2);
  assert.equal(result.you, null);
});

test('loadLeaderboard rejects on HTTP errors, network errors, and malformed bodies', async () => {
  const base = { root: 'https://x.test', token: 't', anonKey: 'a' };
  await assert.rejects(loadLeaderboard({ ...base, fetchImpl: async () => ({ ok: false, status: 500 }) }), { status: 500 });
  await assert.rejects(loadLeaderboard({ ...base, fetchImpl: async () => { throw new TypeError('offline'); } }));
  await assert.rejects(loadLeaderboard({ ...base, fetchImpl: async () => ({ ok: true, json: async () => ({ nope: 1 }) }) }));
  await assert.rejects(loadLeaderboard({ ...base, fetchImpl: async () => ({ ok: true, json: async () => { throw new SyntaxError('bad'); } }) }));
});

test('the table has a column per game, highlights the viewer, and uses short titles', () => {
  const html = ready(data, { shortTitles: { 'treasure-map': 'Treasure' } });
  assert.match(html, /<th scope="col" class="board-num">Rank<\/th><th scope="col">Name<\/th><th scope="col" class="board-num board-game">Memory Mapper<\/th><th scope="col" class="board-num board-game">Treasure<\/th><th scope="col" class="board-num">Total<\/th>/);
  assert.match(html, /<tr class="board-you">[\s\S]*Sam \(you\)[\s\S]*<td class="board-num board-game">1<\/td><td class="board-num board-game">0<\/td><td class="board-num board-total">1<\/td>/);
  assert.equal((html.match(/board-you/g) || []).length, 1);
  assert.ok(!html.includes('Instructor accounts'));
  // Per-game cells carry board-game so phones can hide them.
  assert.equal((html.match(/<td class="board-num board-game">/g) || []).length, 4);
});

test('a viewer outside the listed entries is appended after a separator', () => {
  const html = ready({ ...data, entries: [data.entries[0]], you: { rank: 40, name: 'Sam', total: 2, byGame: { 'memory-map': 2 } } });
  assert.match(html, /board-gap[\s\S]*<tr class="board-you"><td class="board-num">40<\/td><th scope="row">Sam \(you\)/);
});

test('names are escaped', () => {
  const html = ready({ ...data, entries: [{ rank: 1, name: '<img src=x onerror=1>&"', total: 0, byGame: {} }] });
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img src=x onerror=1&gt;&amp;&quot;/);
});

test('each state is one short sentence', () => {
  const text = state => renderLeaderboard(state).replace(/<[^>]+>/g, '').trim();
  assert.equal(text({ status: 'offline' }), 'The leaderboard needs the online version.');
  assert.equal(text({ status: 'guest' }), 'Sign in to see the leaderboard.');
  assert.equal(text({ status: 'loading' }), 'Loading…');
  assert.equal(text({ status: 'error' }), 'The leaderboard could not load. Retry');
  assert.match(renderLeaderboard({ status: 'error' }), /<button[^>]*data-board-retry/);
  assert.equal(text({ status: 'ready', data: { games, entries: [], you: null } }), 'No exercises completed yet.');
});

test('instructors see one note under the table, and under the empty message', () => {
  assert.match(ready(data, { instructor: true }), /<\/table><\/div><p[^>]*>Instructor accounts are not ranked\.<\/p>/);
  assert.match(ready({ games, entries: [], you: null }, { instructor: true }), /No exercises completed yet\.<\/p><p[^>]*>Instructor accounts/);
});
