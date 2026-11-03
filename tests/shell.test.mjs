import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreviewAuth, progressStorageKey, resolveRoute, validateCredentials } from '../src/auth.js';
import { games } from '../src/games.js';
import { LOGIN_OUTPUT, LOGIN_PROGRAM, LOGIN_SECRET, LOGIN_TRACE } from '../src/login-code.js';

const routes = ['login', 'signup', 'reset', 'home', 'memory-mapper'];
const memoryStorage = () => {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};

test('signed-out visitors see login and return to the page they asked for', () => {
  assert.deepEqual(resolveRoute('', null, routes), { view: 'login', next: 'home' });
  assert.deepEqual(resolveRoute('#/memory-mapper', null, routes), { view: 'login', next: 'memory-mapper' });
  assert.deepEqual(resolveRoute('#/login', null, routes), { view: 'login' });
  assert.deepEqual(resolveRoute('#/signup', null, routes), { view: 'signup' });
  assert.deepEqual(resolveRoute('#/reset', null, routes), { view: 'reset' });
});

test('signed-in visitors skip login, and unknown routes go home', () => {
  const session = { kind: 'guest', name: 'Guest' };
  assert.deepEqual(resolveRoute('#/login', session, routes), { view: 'home' });
  assert.deepEqual(resolveRoute('#/signup', session, routes), { view: 'home' });
  assert.deepEqual(resolveRoute('#/memory-mapper', session, routes), { view: 'memory-mapper' });
  assert.deepEqual(resolveRoute('#/nope', session, routes), { view: 'home' });
});

test('credentials are validated per form mode', () => {
  assert.deepEqual(Object.keys(validateCredentials('signin', {})), ['email', 'password']);
  assert.deepEqual(Object.keys(validateCredentials('signin', { email: 'not-an-email', password: 'x' })), ['email']);
  assert.deepEqual(validateCredentials('signin', { email: ' a@ufl.edu ', password: 'x' }), {});
  assert.deepEqual(Object.keys(validateCredentials('signup', { email: 'a@ufl.edu', password: 'short' })), ['name', 'password']);
  assert.deepEqual(validateCredentials('signup', { name: 'Al', email: 'a@ufl.edu', password: 'long enough' }), {});
  assert.deepEqual(validateCredentials('reset', { email: 'a@ufl.edu' }), {});
  assert.match(validateCredentials('signup', { name: 'Al', email: 'a@ufl.edu', password: '        ' }).password, /not only spaces/);
});

test('the preview session survives a reload, never stores the password, and clears on sign-out', async () => {
  const storage = memoryStorage();
  await createPreviewAuth(storage).signIn({ email: ' student@ufl.edu ', password: 'secret-password' });
  assert.ok(![...storage.values.values()].join().includes('secret-password'));
  const reloaded = createPreviewAuth(storage);
  assert.deepEqual(reloaded.current(), { kind: 'account', name: 'student', email: 'student@ufl.edu', role: 'student' });
  await reloaded.signOut();
  assert.equal(createPreviewAuth(storage).current(), null);
});

test('malformed or blocked storage leaves the visitor signed out without throwing', async () => {
  const storage = memoryStorage();
  storage.setItem('memory-mapper.session.v1', '{broken');
  assert.equal(createPreviewAuth(storage).current(), null);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  const auth = createPreviewAuth(blocked);
  await auth.continueAsGuest();
  assert.equal(auth.current().kind, 'guest');
});

test('each account keeps its own progress, and guests keep the original key', () => {
  assert.equal(progressStorageKey({ kind: 'guest', name: 'Guest' }), 'memory-mapper.completed.v2');
  assert.equal(progressStorageKey(null), 'memory-mapper.completed.v2');
  assert.equal(progressStorageKey({ kind: 'account', name: 'A', email: 'A@ufl.edu' }), progressStorageKey({ kind: 'account', name: 'A', email: 'a@ufl.edu' }));
  assert.notEqual(progressStorageKey({ kind: 'account', name: 'A', email: 'a@ufl.edu' }), progressStorageKey({ kind: 'account', name: 'B', email: 'b@ufl.edu' }));
});

test('the login example steps through its program with the values it really computes', () => {
  const rows = LOGIN_PROGRAM.split('\n');
  assert.ok(LOGIN_PROGRAM.includes(`string secret = "${LOGIN_SECRET}";`));
  // Decode independently, so the trace can't just agree with itself.
  const decoded = [...LOGIN_SECRET].map(char => String.fromCharCode(char.charCodeAt(0) - 1));
  let next = 0, printed = '';
  for (const { row, note, prints } of LOGIN_TRACE) {
    if (rows[row].includes('for (')) assert.equal(note, `c = '${LOGIN_SECRET[next]}'`);
    if (rows[row].includes('char letter')) assert.equal(note, `letter = '${decoded[next]}'`);
    if (prints) {
      assert.match(rows[row], /cout << letter/);
      printed += decoded[next++];
      assert.equal(prints, printed);
    }
  }
  assert.equal(printed, LOGIN_OUTPUT);
  assert.equal(LOGIN_OUTPUT, 'Go Gators');
});

test('only games with a route can be opened', () => {
  for (const game of games) assert.equal(Boolean(game.route), game.status === 'active', game.id);
});
