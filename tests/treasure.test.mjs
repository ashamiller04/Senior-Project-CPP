import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { completedFromServer, displayAddress, gradeChoice, nextProblemIndex, parseStoredProgress, sameAddress, TREASURE_GAME_ID, treasureProgressKey } from '../src/treasure-logic.js';
import { createGameClient, newSubmissionId } from '../src/game-api.js';
import { PROGRESS_KEY, progressStorageKey } from '../src/auth.js';
import { games } from '../src/games.js';

const content = JSON.parse(readFileSync('content/treasure.json', 'utf8'));
const problems = content.problems.filter(problem => !problem.draft);

test('content: each published problem\'s answer is the chest at the address the map stores', () => {
  assert.equal(content.gameId, TREASURE_GAME_ID);
  assert.ok(problems.length >= 2, 'At least two published problems');
  for (const problem of problems) {
    const matching = problem.chests.filter(chest => sameAddress(chest.address, problem.map.address));
    assert.deepEqual(matching.map(chest => chest.id), [problem.answer], problem.id);
    assert.equal(problem.levelId, `treasure-${problem.id}`);
    assert.ok(existsSync(`assets/treasure/${problem.map.image}`), problem.map.image);
    for (const chest of problem.chests) assert.ok(content.scene.spots[chest.id], `${chest.id} has a place in the scene`);
  }
  for (const file of ['chest.webp', 'chest-selected.webp', 'chest-correct.webp', content.scene.image, 'how-to-play-1.png', 'how-to-play-2.png', 'how-to-play-3.png', 'thumb-chest.webp']) {
    assert.ok(existsSync(`assets/treasure/${file}`), file);
  }
});

test('grading: the matching chest is correct; another chest explains with both addresses', () => {
  const [first] = problems;
  const right = gradeChoice(first, 'chest1');
  assert.equal(right.correct, true);
  assert.match(right.message, /map stores 0x00500ba1, the address of chest_1/, 'Addresses read in lowercase, like Memory Mapper');
  const wrong = gradeChoice(first, 'chest2');
  assert.equal(wrong.correct, false);
  assert.match(wrong.message, /&chest_2 is 0x001200ff, but map stores 0x00500ba1/);
  assert.doesNotMatch(wrong.message, /chest_1/, 'A wrong answer does not name the right chest');
  assert.equal(gradeChoice(first, 'chest9'), null);
});

test('addresses compare by value', () => {
  assert.equal(sameAddress('0x00500BA1', '0x500ba1'), true);
  assert.equal(sameAddress('0x1', '0x2'), false);
  assert.equal(sameAddress('not an address', '0x1'), false);
  assert.equal(displayAddress('0x00500BA1'), '0x00500ba1', 'Shown in lowercase with the authored leading zeros');
});

test('next problem: the next unfinished one, wrapping, or -1 when all are done', () => {
  const ids = problems.map(problem => problem.id), last = ids.length - 1;
  assert.equal(nextProblemIndex(problems, new Set(), 0), 1);
  assert.equal(nextProblemIndex(problems, new Set([ids[1]]), 0), ids.length > 2 ? 2 : 0, 'Skips a finished problem');
  assert.equal(nextProblemIndex(problems, new Set(ids.slice(1)), 1), 0, 'Wraps to the start');
  assert.equal(nextProblemIndex(problems, new Set(ids), last), -1);
  // The first unfinished problem, as used when the game opens.
  assert.equal(nextProblemIndex(problems, new Set([ids[0]]), last), 1);
});

test('progress: per-account keys like Memory Mapper, stored IDs filtered, server rows matched by level and version', () => {
  assert.equal(treasureProgressKey(progressStorageKey(null), PROGRESS_KEY), 'treasure-map.completed.v1');
  const account = treasureProgressKey(progressStorageKey({ kind: 'account', name: 'A', email: 'A@ufl.edu' }), PROGRESS_KEY);
  assert.equal(account, 'treasure-map.completed.v1:a@ufl.edu');
  assert.notEqual(account, treasureProgressKey(progressStorageKey({ kind: 'account', name: 'B', email: 'b@ufl.edu' }), PROGRESS_KEY));
  assert.deepEqual([...parseStoredProgress('["ex1-p1","unknown",4]', problems)], ['ex1-p1']);
  assert.deepEqual([...parseStoredProgress('{broken', problems)], []);
  assert.deepEqual([...parseStoredProgress(null, problems)], []);
  const rows = [
    { levelId: 'treasure-ex1-p2', levelVersion: 1, completed: true },
    { levelId: 'treasure-ex1-p3', levelVersion: 1, completed: false },
    { levelId: 'treasure-ex1-p1', levelVersion: 0, completed: true },
    { levelId: 'guided-frames', levelVersion: 1, completed: true }, null
  ];
  assert.deepEqual([...completedFromServer(rows, problems, 1)], ['ex1-p2']);
  assert.deepEqual([...completedFromServer({}, problems, 1)], []);
});

test('the home catalog lists the treasure game as active with its own view', () => {
  const game = games.find(item => item.id === TREASURE_GAME_ID);
  assert.equal(game.status, 'active');
  assert.equal(game.route, 'treasure-map');
  assert.equal(game.unit, 'exercises');
});

const response = (status, body = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('game client: offline makes no requests', async () => {
  const statuses = [];
  const client = createGameClient({ gameId: 'treasure-map', base: '', fetchImpl: () => { throw new Error('no network'); }, onStatus: status => statuses.push(status) });
  assert.equal(client.online, false);
  assert.equal(await client.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest1' } }), null);
  assert.deepEqual(await client.loadProgress(), []);
  assert.deepEqual(statuses, ['offline']);
});

test('game client: posts one submission per answer, retries with the same ID, and reports status', async () => {
  const calls = [], statuses = [];
  let failures = 1;
  const client = createGameClient({ gameId: 'treasure-map', base: 'http://api.test/game-api/', anonKey: 'anon', token: 'build',
    retryDelays: [0], wait: async () => {}, onStatus: status => statuses.push(status),
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (init?.method === 'POST' && failures-- > 0) return response(503);
      return init?.method === 'POST' ? response(201, { correct: true, progress: { completed: true } }) : response(200, { progress: [{ levelId: 'treasure-ex1-p1' }] });
    } });
  client.setToken('session');
  const result = await client.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest1' } });
  assert.equal(result.correct, true);
  assert.equal(calls.length, 2);
  const [first, second] = calls.map(call => JSON.parse(call.init.body));
  assert.equal(first.submissionId, second.submissionId, 'A transport retry reuses the submission ID');
  assert.deepEqual({ ...first, submissionId: undefined }, { submissionId: undefined, gameId: 'treasure-map', levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest1' } });
  assert.equal(calls[0].url, 'http://api.test/game-api/submissions');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer session');
  assert.equal(calls[0].init.headers.apikey, 'anon');
  await client.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest1' } });
  assert.notEqual(JSON.parse(calls[2].init.body).submissionId, first.submissionId, 'A new answer gets a new ID');
  assert.deepEqual(await client.loadProgress(), [{ levelId: 'treasure-ex1-p1' }]);
  assert.equal(calls[3].url, 'http://api.test/game-api/progress?gameId=treasure-map');
  assert.deepEqual(statuses, ['saved', 'saved', 'saving', 'saved', 'saving', 'saved'], 'setToken re-reports the idle status');
  client.setToken(null);
  await client.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest2' } });
  assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer build', 'Signing out restores the build token');
});

test('game client: rejected answers and network failures resolve to null and report Not saved', async () => {
  const statuses = [];
  const rejecting = createGameClient({ gameId: 'treasure-map', base: 'http://api.test', token: 'session', retryDelays: [], onStatus: status => statuses.push(status), fetchImpl: async () => response(422) });
  assert.equal(await rejecting.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'x' } }), null);
  assert.equal(statuses.at(-1), 'failed');
  const offline = createGameClient({ gameId: 'treasure-map', base: 'http://api.test', token: 'session', retryDelays: [0], wait: async () => {}, fetchImpl: async () => { throw new TypeError('network'); } });
  assert.equal(await offline.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest1' } }), null);
  assert.deepEqual(await offline.loadProgress(), []);
  const denied = createGameClient({ gameId: 'treasure-map', base: 'http://api.test', token: 'expired', fetchImpl: async () => response(401) });
  assert.deepEqual(await denied.loadProgress(), []);
});

test('game client: a grader that hit its resource limit (546 or WORKER_LIMIT) is not retried', async () => {
  const limited = body => ({ ...response(body ? 503 : 546), clone: () => ({ text: async () => body }) });
  for (const reply of [limited(''), limited('{"code":"WORKER_LIMIT","message":"Function failed due to not having enough compute resources"}')]) {
    let calls = 0;
    const statuses = [];
    const client = createGameClient({ gameId: 'memory-leaks', base: 'http://api.test', token: 'session', retryDelays: [0, 0], wait: async () => {},
      onStatus: status => statuses.push(status), fetchImpl: async () => { calls++; return reply; } });
    assert.equal(await client.submit({ levelId: 'memory-leaks-array', levelVersion: 1, answer: { code: 'int main() {}' } }), null);
    assert.deepEqual([calls, statuses.at(-1)], [1, 'failed']);
  }
  // Other server errors are still retried.
  let calls = 0;
  const client = createGameClient({ gameId: 'memory-leaks', base: 'http://api.test', token: 'session', retryDelays: [0, 0], wait: async () => {},
    fetchImpl: async () => (++calls < 3 ? { ...response(503), clone: () => ({ text: async () => '{"error":{"code":"DATABASE_UNAVAILABLE"}}' }) } : response(201, { correct: true })) });
  assert.deepEqual(await client.submit({ levelId: 'memory-leaks-array', levelVersion: 1, answer: { code: 'int main() {}' } }), { correct: true });
  assert.equal(calls, 3);
});

test('game client: a guest without a token records nothing and is not shown as Not saved', async () => {
  const statuses = [];
  let calls = 0;
  const client = createGameClient({ gameId: 'treasure-map', base: 'http://api.test', token: '', fetchImpl: async () => { calls++; return response(401); }, onStatus: status => statuses.push(status) });
  assert.equal(await client.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest1' } }), null);
  assert.deepEqual(await client.loadProgress(), []);
  assert.equal(calls, 0);
  assert.deepEqual(statuses, ['offline']);
  client.setToken('session');
  assert.equal(statuses.at(-1), 'saved', 'Signing in switches to recording');
});

test('submission IDs are version-4 UUIDs, with or without randomUUID', () => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(newSubmissionId(), uuid);
  assert.match(newSubmissionId({ getRandomValues: bytes => bytes.fill(255) }), uuid);
});

/** A fetch whose replies the test releases one at a time, to order replies around account changes. */
function heldFetch() {
  const calls = [];
  const fetchImpl = (url, init = {}) => new Promise(resolve => calls.push({ url, init, resolve }));
  return { calls, fetchImpl };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('game client: a retried answer keeps the token it was queued with, even if the account changes during the wait', async () => {
  const auths = [];
  const client = createGameClient({ gameId: 'treasure-map', base: 'http://api.test', token: '', retryDelays: [1000],
    // The student signs out and someone else signs in while the retry waits.
    wait: async () => { client.setToken('token-b'); },
    fetchImpl: async (url, init) => { auths.push(init.headers.Authorization); return auths.length === 1 ? response(503) : response(201, { correct: true, progress: { completed: true } }); } });
  client.setToken('token-a');
  const result = await client.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest1' } });
  assert.deepEqual(auths, ['Bearer token-a', 'Bearer token-a'], 'Never sent under the next account');
  assert.equal(result, null, 'The reply belongs to the earlier account, so the caller does not apply it');
});

test('game client: an answer still queued when the account changes is dropped, and the status follows the new account', async () => {
  const statuses = [];
  const { calls, fetchImpl } = heldFetch();
  const client = createGameClient({ gameId: 'treasure-map', base: 'http://api.test', token: 'token-a', fetchImpl, onStatus: status => statuses.push(status) });
  const first = client.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest2' } });
  const queued = client.submit({ levelId: 'treasure-ex1-p1', levelVersion: 1, answer: { choice: 'chest1' } });
  await settle();
  assert.equal(calls.length, 1);
  client.setToken('');
  calls[0].resolve(response(201, { correct: false }));
  assert.equal(await first, null);
  assert.equal(await queued, null);
  assert.equal(calls.length, 1, 'The queued answer is never sent');
  assert.equal(statuses.at(-1), 'offline', 'A guest is shown as Offline, not Saved');
});

test('game client: a progress reply that arrives after the account changed is ignored', async () => {
  const { calls, fetchImpl } = heldFetch();
  const client = createGameClient({ gameId: 'treasure-map', base: 'http://api.test', token: 'token-a', fetchImpl });
  const loading = client.loadProgress();
  await settle();
  client.setToken('token-b');
  calls[0].resolve(response(200, { progress: [{ levelId: 'treasure-ex1-p1', levelVersion: 1, completed: true }] }));
  assert.deepEqual(await loading, []);
  const again = client.loadProgress();
  client.setToken('token-b');
  await settle();
  calls[1].resolve(response(200, { progress: [{ levelId: 'treasure-ex1-p2' }] }));
  assert.deepEqual(await again, [{ levelId: 'treasure-ex1-p2' }], 'Setting the same token again is not an account change');
});
