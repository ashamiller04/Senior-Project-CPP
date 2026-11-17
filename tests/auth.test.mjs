import test from 'node:test';
import assert from 'node:assert/strict';
import { authErrorMessage, createPreviewAuth, createSupabaseAuth, LINK_ERROR, ROLE_RETRY_MS, SUPABASE_STORAGE_KEY, validateCredentials } from '../src/auth.js';
import { createApiClient } from '../src/api.js';

const URL_BASE = 'https://project.example.test';
const API = `${URL_BASE}/functions/v1/game-api`;
const memoryStorage = () => {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};
const base64url = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (sub, tag) => `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url({ sub, tag, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.signature`;
const user = (id, email, name) => ({ id, aud: 'authenticated', role: 'authenticated', email, user_metadata: name ? { display_name: name } : {}, app_metadata: {}, identities: [{ id }], created_at: '2026-11-15T00:00:00Z' });
const tokenResponse = (id, email, name, tag = 'first') => ({ access_token: jwt(id, tag), refresh_token: `refresh-${tag}`, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: user(id, email, name) });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Supabase-Api-Version': '2024-01-01' } });

/** A fetch stand-in that answers Auth and game API routes and records each request. */
function backend(routes) {
  const requests = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const headers = new Headers(init.headers);
    const request = { method: init.method || 'GET', path: url.pathname, search: url.search, headers, body: init.body ? JSON.parse(init.body) : undefined };
    requests.push(request);
    const handler = routes[`${request.method} ${request.path}`];
    if (!handler) return json(404, { code: 'not_found', message: 'Not found' });
    return handler(request);
  };
  return { requests, fetchImpl };
}
const adapter = (fetchImpl, storage = memoryStorage(), options = {}) => createSupabaseAuth({ url: `${URL_BASE}/`, anonKey: 'anon-key', apiBase: API,
  storage, fetchImpl, clientOptions: { autoRefreshToken: false }, redirectTo: () => 'http://127.0.0.1:4173/', ...options });
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test('signing in returns the account with the backend role and keeps the session for the next visit', async () => {
  const storage = memoryStorage();
  const { requests, fetchImpl } = backend({
    'POST /auth/v1/token': () => json(200, tokenResponse('user-1', 'ada@ufl.edu', 'Ada Lovelace')),
    'GET /functions/v1/game-api/me': () => json(200, { id: 'user-1', role: 'instructor' })
  });
  const auth = adapter(fetchImpl, storage);
  await auth.ready;
  assert.equal(auth.preview, false);
  assert.equal(auth.current(), null);
  const session = await auth.signIn({ email: ' ada@ufl.edu ', password: 'correct horse' });
  assert.deepEqual(Object.keys(session).sort(), ['email', 'kind', 'name', 'role', 'token']);
  assert.deepEqual({ ...session, token: undefined }, { kind: 'account', name: 'Ada Lovelace', email: 'ada@ufl.edu', role: 'instructor', token: undefined });
  const login = requests.find(request => request.path === '/auth/v1/token');
  assert.equal(login.search, '?grant_type=password');
  assert.equal(login.headers.get('apikey'), 'anon-key');
  assert.deepEqual({ email: login.body.email, password: login.body.password }, { email: 'ada@ufl.edu', password: 'correct horse' });
  const me = requests.find(request => request.path.endsWith('/me'));
  assert.equal(me.headers.get('Authorization'), `Bearer ${session.token}`);
  assert.equal(me.headers.get('apikey'), 'anon-key');
  assert.ok(storage.values.has(SUPABASE_STORAGE_KEY), 'Supabase keeps the session in storage');
  assert.ok(![...storage.values.values()].join().includes('correct horse'), 'The password is never stored');

  const reloaded = adapter(fetchImpl, storage);
  assert.equal(reloaded.current(), null, 'Nothing is shown before the session is restored');
  await reloaded.ready;
  assert.deepEqual(reloaded.current(), session, 'The role is asked for again, never read from storage');
  assert.equal(requests.filter(request => request.path.endsWith('/me')).length, 2);
});

test('signing out forgets the role, so a promotion shows at the next sign-in without a reload', async () => {
  let role = 'student';
  const { fetchImpl } = backend({
    'POST /auth/v1/token': () => json(200, tokenResponse('user-1', 'ada@ufl.edu', 'Ada Lovelace')),
    'POST /auth/v1/logout': () => new Response(null, { status: 204 }),
    'GET /functions/v1/game-api/me': () => json(200, { id: 'user-1', role })
  });
  const auth = adapter(fetchImpl);
  await auth.ready;
  assert.equal((await auth.signIn({ email: 'ada@ufl.edu', password: 'correct horse' })).role, 'student');
  role = 'instructor';
  await auth.signOut();
  assert.equal((await auth.signIn({ email: 'ada@ufl.edu', password: 'correct horse' })).role, 'instructor');
});

test('the role falls back to student when the backend cannot be reached, and a removed account is signed out', async () => {
  let meStatus = 0;
  const { fetchImpl } = backend({
    'POST /auth/v1/token': () => json(200, tokenResponse('user-2', 'bo@ufl.edu')),
    'POST /auth/v1/logout': () => new Response(null, { status: 204 }),
    'GET /functions/v1/game-api/me': () => { if (!meStatus) throw new TypeError('offline'); return json(meStatus, { error: { code: 'ACCOUNT_NOT_AVAILABLE' } }); }
  });
  const storage = memoryStorage();
  const auth = adapter(fetchImpl, storage);
  await auth.ready;
  const session = await auth.signIn({ email: 'bo@ufl.edu', password: 'password1' });
  assert.equal(session.role, 'student');
  assert.equal(session.name, 'bo', 'Without a stored display name, the email name is used');

  meStatus = 401;
  const reloaded = adapter(fetchImpl, storage);
  await reloaded.ready;
  assert.equal(reloaded.current(), null);
  assert.equal(storage.values.has(SUPABASE_STORAGE_KEY), false);
});

test('Auth errors become messages the student can act on; network failures are left to the shell', async () => {
  const replies = [];
  const { fetchImpl } = backend({
    'POST /auth/v1/token': () => replies.shift()(),
    'POST /auth/v1/signup': () => replies.shift()(),
    'POST /auth/v1/recover': () => replies.shift()()
  });
  const auth = adapter(fetchImpl);
  await auth.ready;
  const attempt = async (call, reply) => { replies.push(reply); try { await call(); } catch (error) { return error; } return null; };
  const signIn = () => auth.signIn({ email: 'a@ufl.edu', password: 'wrong-password' });
  assert.equal((await attempt(signIn, () => json(400, { code: 'invalid_credentials', message: 'Invalid login credentials' }))).userMessage, 'Email or password is incorrect.');
  assert.match((await attempt(signIn, () => json(400, { error_code: 'email_not_confirmed', msg: 'Email not confirmed' }))).userMessage, /Confirm your email/);
  const offline = await attempt(signIn, () => { throw new TypeError('Failed to fetch'); });
  assert.ok(offline && !offline.userMessage, 'A network failure keeps the shell’s connection message');
  const signUp = () => auth.signUp({ name: 'A', email: 'a@ufl.edu', password: 'long enough' });
  assert.match((await attempt(signUp, () => json(422, { code: 'user_already_exists', message: 'User already registered' }))).userMessage, /already exists/);
  assert.match((await attempt(() => auth.requestPasswordReset({ email: 'a@ufl.edu' }), () => json(429, { code: 'over_email_send_rate_limit', message: 'rate limited' }))).userMessage, /Wait a minute/);
  assert.equal(authErrorMessage({ status: 500, message: 'boom' }), '');
  assert.equal(authErrorMessage({ status: 400, message: 'Invalid login credentials' }), 'Email or password is incorrect.');
});

test('signing up stores the name for the profile and reports when email confirmation comes first', async () => {
  const replies = [];
  const { requests, fetchImpl } = backend({
    'POST /auth/v1/signup': () => replies.shift(),
    'GET /functions/v1/game-api/me': () => json(200, { id: 'user-3', role: 'student' })
  });
  const auth = adapter(fetchImpl);
  await auth.ready;
  replies.push(json(200, { ...user('user-3', 'cy@ufl.edu', 'Cy Young'), confirmation_sent_at: '2026-11-15T00:00:00Z' }));
  assert.equal(await auth.signUp({ name: '  Cy Young ', email: 'cy@ufl.edu', password: 'long enough' }), null, 'Confirmation required: no session yet');
  const signup = requests.find(request => request.path === '/auth/v1/signup');
  assert.deepEqual(signup.body.data, { display_name: 'Cy Young' });
  assert.match(signup.search, /redirect_to=http%3A%2F%2F127\.0\.0\.1%3A4173%2F/);
  assert.equal(auth.current(), null);

  // With confirmations on, Auth answers an existing email with a user that has no identities.
  replies.push(json(200, { ...user('user-x', 'cy@ufl.edu'), identities: [] }));
  await assert.rejects(auth.signUp({ name: 'Cy', email: 'cy@ufl.edu', password: 'long enough' }), error => /already exists/.test(error.userMessage));

  replies.push(json(200, tokenResponse('user-3', 'cy@ufl.edu', 'Cy Young')));
  const session = await auth.signUp({ name: 'Cy Young', email: 'cy@ufl.edu', password: 'long enough' });
  assert.equal(session.name, 'Cy Young');
  assert.equal(session.role, 'student');
});

test('guests stay local: no network, and the guest choice survives a reload', async () => {
  const { requests, fetchImpl } = backend({});
  const storage = memoryStorage();
  const auth = adapter(fetchImpl, storage);
  await auth.ready;
  assert.deepEqual(await auth.continueAsGuest(), { kind: 'guest', name: 'Guest' });
  const reloaded = adapter(fetchImpl, storage);
  await reloaded.ready;
  assert.deepEqual(reloaded.current(), { kind: 'guest', name: 'Guest' });
  await reloaded.signOut();
  assert.equal(reloaded.current(), null);
  assert.equal(requests.length, 0);
});

test('signing out forgets the session even when the server cannot be reached', async () => {
  const { fetchImpl } = backend({
    'POST /auth/v1/token': () => json(200, tokenResponse('user-4', 'di@ufl.edu')),
    'POST /auth/v1/logout': () => { throw new TypeError('offline'); },
    'GET /functions/v1/game-api/me': () => json(200, { id: 'user-4', role: 'student' })
  });
  const storage = memoryStorage();
  const auth = adapter(fetchImpl, storage);
  await auth.ready;
  await auth.signIn({ email: 'di@ufl.edu', password: 'password1' });
  await auth.signOut();
  assert.equal(auth.current(), null);
  assert.equal(storage.values.has(SUPABASE_STORAGE_KEY), false);
  const reloaded = adapter(fetchImpl, storage);
  await reloaded.ready;
  assert.equal(reloaded.current(), null);
});

/** Stands in for the Supabase client so tests can send the events it emits. */
function fakeClient({ session = null, initError = null } = {}) {
  const state = { emit: null, updates: [] };
  state.Client = class {
    initialize() { return Promise.resolve({ error: initError }); }
    getSession() { return Promise.resolve({ data: { session } }); }
    onAuthStateChange(callback) { state.emit = callback; return { data: { subscription: { unsubscribe() {} } } }; }
    updateUser(attributes) { state.updates.push(attributes); return Promise.resolve({ data: { user: session.user }, error: null }); }
    signOut() { return Promise.resolve({ error: null }); }
  };
  return state;
}

test('refreshed tokens and sign-outs from another tab reach listeners', async () => {
  const start = tokenResponse('user-5', 'ed@ufl.edu', 'Ed');
  const client = fakeClient({ session: start });
  const { requests, fetchImpl } = backend({ 'GET /functions/v1/game-api/me': () => json(200, { id: 'user-5', role: 'student' }) });
  const auth = adapter(fetchImpl, memoryStorage(), { Client: client.Client });
  await auth.ready;
  const seen = [];
  auth.onChange(session => seen.push(session));
  const refreshed = tokenResponse('user-5', 'ed@ufl.edu', 'Ed', 'second');
  client.emit('TOKEN_REFRESHED', refreshed);
  await tick();
  assert.equal(auth.current().token, refreshed.access_token);
  assert.equal(seen.at(-1).token, refreshed.access_token);
  assert.equal(requests.filter(request => request.path.endsWith('/me')).length, 1, 'A refresh does not ask for the role again');
  client.emit('SIGNED_OUT', null);
  await tick();
  assert.equal(auth.current(), null);
  assert.equal(seen.at(-1), null);
});

test('a reset link asks for a new password until one is saved', async () => {
  const start = tokenResponse('user-6', 'fay@ufl.edu', 'Fay');
  const client = fakeClient({ session: start });
  const { fetchImpl } = backend({ 'GET /functions/v1/game-api/me': () => json(200, { id: 'user-6', role: 'student' }) });
  const auth = adapter(fetchImpl, memoryStorage(), { Client: client.Client });
  await auth.ready;
  let notified = 0;
  auth.onChange(() => notified++);
  assert.equal(auth.recovering, false);
  client.emit('PASSWORD_RECOVERY', start);
  await tick();
  assert.equal(auth.recovering, true);
  assert.equal(notified, 1);
  await auth.updatePassword({ password: 'a new password' });
  assert.deepEqual(client.updates, [{ password: 'a new password' }]);
  assert.equal(auth.recovering, false);
  assert.equal(auth.current().email, 'fay@ufl.edu');
});

test('an expired email link is reported once', async () => {
  const client = fakeClient({ initError: Object.assign(new Error('Email link is invalid or has expired'), { name: 'AuthImplicitGrantRedirectError' }) });
  const auth = adapter(backend({}).fetchImpl, memoryStorage(), { Client: client.Client });
  await auth.ready;
  assert.equal(auth.linkError, LINK_ERROR);
  assert.equal(auth.linkError, '');
});

test('the preview adapter offers the same interface', async () => {
  const preview = createPreviewAuth(memoryStorage());
  for (const name of ['current', 'onChange', 'signIn', 'signUp', 'continueAsGuest', 'requestPasswordReset', 'updatePassword', 'signOut']) assert.equal(typeof preview[name], 'function', name);
  await preview.ready;
  assert.equal(preview.recovering, false);
  assert.equal(preview.linkError, '');
});

test('a new password follows the sign-up rules and needs no email', () => {
  assert.deepEqual(validateCredentials('update', { password: 'long enough' }), {});
  assert.deepEqual(Object.keys(validateCredentials('update', { password: 'short' })), ['password']);
  assert.match(validateCredentials('update', { password: '         ' }).password, /not only spaces/);
});

test('without a user token the API client records nothing, so guests stay local', async () => {
  const statuses = [];
  let calls = 0;
  const api = createApiClient({ base: API, anonKey: 'anon-key', token: '', fetchImpl: async () => { calls++; return json(200, { progress: [] }); }, onStatus: status => statuses.push(status) });
  assert.equal(await api.recordMove({ lessonId: 'frames', levelVersion: 2, stepIndex: 0, choice: 'x', target: 'stack' }), null);
  assert.deepEqual(await api.loadProgress(), []);
  assert.equal(calls, 0);
  api.setToken('user-token');
  await api.loadProgress();
  assert.equal(calls, 1);
  assert.deepEqual(statuses, ['offline', 'saved']);
});

test('a failed role lookup is not kept: it is asked again at most every 15 s, and listeners hear the real role', async () => {
  let clock = 1_000_000, me = 'offline';
  const { requests, fetchImpl } = backend({
    'POST /auth/v1/token': () => json(200, tokenResponse('user-9', 'ivy@ufl.edu', 'Ivy')),
    'GET /functions/v1/game-api/me': () => {
      if (me === 'offline') throw new TypeError('offline');
      return me === 'busy' ? json(503, {}) : json(200, { id: 'user-9', role: 'instructor' });
    }
  });
  const auth = adapter(fetchImpl, memoryStorage(), { now: () => clock });
  await auth.ready;
  const seen = [];
  auth.onChange(session => seen.push(session));
  const lookups = () => requests.filter(request => request.path.endsWith('/me')).length;
  assert.equal((await auth.signIn({ email: 'ivy@ufl.edu', password: 'password1' })).role, 'student', 'Plays as a student meanwhile');
  assert.equal(lookups(), 1);
  me = 'busy';
  auth.current(); await tick();
  assert.equal(lookups(), 1, 'No request before the pause ends');
  clock += ROLE_RETRY_MS;
  auth.current(); auth.current(); await tick();
  assert.equal(lookups(), 2, 'One request per pause, however often the shell asks');
  assert.equal(auth.current().role, 'student', 'A server error is not kept either');
  me = 'up';
  clock += ROLE_RETRY_MS;
  auth.current(); await tick();
  assert.equal(lookups(), 3);
  assert.equal(auth.current().role, 'instructor');
  assert.equal(seen.at(-1).role, 'instructor', 'The shell hears the change and can show Create a level');
  clock += ROLE_RETRY_MS;
  auth.current(); await tick();
  assert.equal(lookups(), 3, 'The real role is kept');
});

/** A fetch whose replies the test releases one at a time. */
function heldFetch() {
  const calls = [];
  const fetchImpl = (url, init = {}) => new Promise(resolve => calls.push({ url, init, resolve }));
  return { calls, fetchImpl };
}

test('API client: a retried move keeps its token; a queued move and a late progress reply are dropped after the account changes', async () => {
  const progress = [], auths = [];
  const api = createApiClient({ base: API, anonKey: 'anon-key', token: '', retryDelays: [1000], onProgress: items => progress.push(...items),
    wait: async () => { api.setToken('token-b'); },
    fetchImpl: async (url, init) => { auths.push(new Headers(init.headers).get('Authorization')); return auths.length === 1 ? json(503, {}) : json(201, { progress: { levelId: 'guided-frames', completed: true } }); } });
  api.setToken('token-a');
  assert.equal(await api.recordMove({ lessonId: 'frames', levelVersion: 2, stepIndex: 0, choice: 'x', target: 'stack' }), null);
  assert.deepEqual(auths, ['Bearer token-a', 'Bearer token-a'], 'The retry is never sent under the next account');
  assert.deepEqual(progress, [], 'The reply does not mark progress for the next account');

  const held = heldFetch();
  const statuses = [];
  const queuedApi = createApiClient({ base: API, anonKey: 'anon-key', token: 'token-a', fetchImpl: held.fetchImpl, onProgress: items => progress.push(...items), onStatus: status => statuses.push(status) });
  const first = queuedApi.recordMove({ lessonId: 'frames', levelVersion: 2, stepIndex: 0, choice: 'x', target: 'stack' });
  const queued = queuedApi.recordMove({ lessonId: 'frames', levelVersion: 2, stepIndex: 1, choice: 'y', target: 'heap' });
  const loading = queuedApi.loadProgress();
  await tick();
  assert.equal(held.calls.length, 2, 'The first move and the progress request are in flight');
  queuedApi.setToken('');
  held.calls[0].resolve(json(201, { progress: { levelId: 'guided-frames', completed: true } }));
  held.calls[1].resolve(json(200, { progress: [{ levelId: 'guided-frames', levelVersion: 2, completed: true }] }));
  assert.equal(await first, null);
  assert.equal(await queued, null);
  assert.deepEqual(await loading, []);
  assert.equal(held.calls.length, 2, 'The queued move is never sent');
  assert.deepEqual(progress, []);
  assert.equal(statuses.at(-1), 'offline');
});
