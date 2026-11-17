// Sign-in state for the shell. Builds with SUPABASE_URL use Supabase Auth; others use a
// preview adapter that checks only the format of what is typed. Both share one interface.
// Passwords are never stored by this app.
import { AuthClient } from '@supabase/auth-js';

const SESSION_KEY = 'memory-mapper.session.v1';
export const PROGRESS_KEY = 'memory-mapper.completed.v2';
export const AUTH_ROUTES = ['login', 'signup', 'reset'];
const MAX_NAME_LENGTH = 80; // Matches profiles.display_name in the backend.
// Preview stand-in for profiles.role, which only an administrator can set. Real accounts
// read role and token from the backend; signing up can never make someone an instructor.
export const PREVIEW_INSTRUCTOR_EMAIL = 'instructor@ufl.edu';
/* global __MEMORY_MAPPER_INSTRUCTOR_TOKEN__ */
const demoInstructorToken = typeof __MEMORY_MAPPER_INSTRUCTOR_TOKEN__ === 'string' ? __MEMORY_MAPPER_INSTRUCTOR_TOKEN__ : '';
const previewAccount = (name, email) => {
  const instructor = email.toLowerCase() === PREVIEW_INSTRUCTOR_EMAIL;
  return { kind: 'account', name, email, role: instructor ? 'instructor' : 'student', ...(instructor && demoInstructorToken ? { token: demoInstructorToken } : {}) };
};
export const MIN_PASSWORD_LENGTH = 8;

/** Returns { field: message } for the given form mode; empty means valid. */
export function validateCredentials(mode, { name = '', email = '', password = '' }) {
  const errors = {};
  if (mode === 'signup') {
    if (!name.trim()) errors.name = 'Enter your name.';
    else if (name.trim().length > MAX_NAME_LENGTH) errors.name = `Use ${MAX_NAME_LENGTH} characters or fewer.`;
  }
  if (mode === 'update') {
    // Setting a new password after a reset link uses the same rules as signing up.
    if (password.length < MIN_PASSWORD_LENGTH) errors.password = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
    else if (!password.trim()) errors.password = 'Use a password that is not only spaces.';
    return errors;
  }
  if (!email.trim()) errors.email = 'Enter your email address.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = 'Enter an email address like name@ufl.edu.';
  if (mode === 'signin' && !password) errors.password = 'Enter your password.';
  if (mode === 'signup') {
    if (password.length < MIN_PASSWORD_LENGTH) errors.password = `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
    else if (!password.trim()) errors.password = 'Use a password that is not only spaces.';
  }
  return errors;
}

export function createPreviewAuth(storage = globalThis.localStorage) {
  // Falls back to memory when browser storage is blocked.
  let session = null;
  try {
    const saved = JSON.parse(storage.getItem(SESSION_KEY));
    if (saved && typeof saved.name === 'string' && ['account', 'guest'].includes(saved.kind)) session = saved;
  } catch { /* Storage is optional. */ }
  const remember = next => {
    session = next;
    try {
      if (next) storage.setItem(SESSION_KEY, JSON.stringify(next));
      else storage.removeItem(SESSION_KEY);
    } catch { /* Storage is optional. */ }
    return next;
  };
  return {
    preview: true,
    ready: Promise.resolve(),
    recovering: false,
    linkError: '',
    current: () => session,
    onChange: () => () => {},
    async signIn({ email }) { const address = email.trim(); return remember(previewAccount(address.split('@')[0], address)); },
    async signUp({ name, email }) { return remember(previewAccount(name.trim(), email.trim())); },
    async continueAsGuest() { return remember({ kind: 'guest', name: 'Guest' }); },
    async requestPasswordReset() {},
    async updatePassword() { return session; },
    async signOut() { remember(null); }
  };
}

/* global __SUPABASE_URL__, __SUPABASE_ANON_KEY__, __MEMORY_MAPPER_API__ */
/** Supabase Auth when the build names a project; the preview adapter otherwise (and in the portable build). */
export function createAuth() {
  // One constant ternary, so esbuild drops the Supabase client from offline builds (see scripts/esbuild-auth.mjs).
  return typeof __SUPABASE_URL__ === 'string' && __SUPABASE_URL__
    ? createSupabaseAuth({ url: __SUPABASE_URL__, anonKey: typeof __SUPABASE_ANON_KEY__ === 'string' ? __SUPABASE_ANON_KEY__ : '',
      apiBase: typeof __MEMORY_MAPPER_API__ === 'string' ? __MEMORY_MAPPER_API__ : '' })
    : createPreviewAuth();
}

export const SUPABASE_STORAGE_KEY = 'memory-mapper.auth.v1';
const ROLES = ['student', 'instructor', 'admin'];
// After a failed role lookup the account plays as a student and asks again at most this often.
export const ROLE_RETRY_MS = 15000;
const AUTH_MESSAGES = {
  invalid_credentials: 'Email or password is incorrect.',
  email_not_confirmed: 'Confirm your email first. Open the link we sent you, then sign in.',
  user_already_exists: 'An account with this email already exists. Sign in instead.',
  email_exists: 'An account with this email already exists. Sign in instead.',
  weak_password: 'Choose a stronger password.',
  same_password: 'Choose a password different from your current one.',
  signup_disabled: 'New accounts are turned off for this site.',
  email_address_invalid: 'This email address cannot be used. Try another.',
  over_email_send_rate_limit: 'Too many emails were sent. Wait a minute and try again.',
  over_request_rate_limit: 'Too many attempts. Wait a minute and try again.',
  session_not_found: 'Your reset link has expired. Request a new one.',
  session_expired: 'Your reset link has expired. Request a new one.'
};
export const LINK_ERROR = 'That email link is invalid or has expired. Request a new one.';
const userError = message => Object.assign(new Error(message), { userMessage: message });

/** Turns an Auth error into one the shell can show. Network failures pass through unchanged. */
export function authErrorMessage(error) {
  const status = Number(error?.status) || 0;
  if (!status || status >= 500) return '';
  if (AUTH_MESSAGES[error.code]) return AUTH_MESSAGES[error.code];
  if (error.message === 'Invalid login credentials') return AUTH_MESSAGES.invalid_credentials;
  if (error.message === 'User already registered') return AUTH_MESSAGES.user_already_exists;
  if (status === 429) return AUTH_MESSAGES.over_request_rate_limit;
  return typeof error.message === 'string' && error.message ? error.message : '';
}
const fail = error => { const message = authErrorMessage(error); return message ? userError(message) : error; };

// Falls back to memory when browser storage is blocked, so sign-in still works for the visit.
function safeStorage(storage) {
  const memory = new Map();
  return {
    getItem: key => { try { return storage.getItem(key); } catch { return memory.get(key) ?? null; } },
    setItem: (key, value) => { try { storage.setItem(key, value); } catch { memory.set(key, value); } },
    removeItem: key => { try { storage.removeItem(key); } catch { /* Storage is optional. */ } memory.delete(key); }
  };
}

const displayName = user => String(user?.user_metadata?.display_name ?? '').trim().slice(0, MAX_NAME_LENGTH)
  || String(user?.email ?? '').split('@')[0] || 'Student';

/**
 * Supabase Auth behind the preview adapter's interface. The client keeps the session in
 * storage and refreshes it; `onChange` reports new tokens and sign-outs from elsewhere.
 * Role comes from the backend's GET /me, never from the client or user metadata.
 */
export function createSupabaseAuth({ url, anonKey, apiBase = '', storage = globalThis.localStorage,
  fetchImpl = (...args) => globalThis.fetch(...args), Client = AuthClient, clientOptions = {}, now = () => Date.now(),
  redirectTo = () => `${globalThis.location.origin}${globalThis.location.pathname}` }) {
  const store = safeStorage(storage);
  const client = new Client({ url: `${url.replace(/\/+$/, '')}/auth/v1`, headers: { apikey: anonKey },
    storageKey: SUPABASE_STORAGE_KEY, storage: store, persistSession: true, autoRefreshToken: true,
    // Implicit links work in any browser. Their #access_token fragment is read before the shell routes.
    detectSessionInUrl: true, flowType: 'implicit', fetch: fetchImpl, ...clientOptions });
  const api = apiBase.replace(/\/+$/, '');
  const roles = new Map(), listeners = new Set();
  let session = null, userId = null, recovering = false, linkError = '', busy = 0, roleRetryAt = 0, roleLookup = null;
  try {
    const saved = JSON.parse(store.getItem(SESSION_KEY));
    if (saved?.kind === 'guest') session = { kind: 'guest', name: 'Guest' };
  } catch { /* Storage is optional. */ }
  const emit = () => { for (const listener of listeners) listener(session); };
  // Asks again for a role that failed to load; listeners hear about it when it changes.
  function retryRole() {
    if (session?.kind !== 'account' || roles.has(userId) || roleLookup || now() < roleRetryAt) return;
    const id = userId;
    roleRetryAt = now() + ROLE_RETRY_MS;
    roleLookup = fetchRole(session.token).then(role => {
      if (!role || id !== userId || session?.kind !== 'account') return;
      roles.set(id, role);
      if (role !== session.role) { session = { ...session, role }; emit(); }
    }, () => {}).finally(() => { roleLookup = null; });
  }

  // Resolves null when the role could not be read (network, timeout, server error); that is not cached.
  async function fetchRole(token) {
    if (!api) return 'student';
    let response;
    try {
      response = await fetchImpl(`${api}/me`, { headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
        ...(globalThis.AbortSignal?.timeout ? { signal: AbortSignal.timeout(10000) } : {}) });
    } catch { return null; }
    if (response.status === 401) throw userError('This account is no longer available.');
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    if (!data) return null;
    return ROLES.includes(data.role) ? data.role : 'student';
  }
  async function adopt(next) {
    if (!roles.has(next.user.id)) {
      const role = await fetchRole(next.access_token);
      if (role) roles.set(next.user.id, role); else roleRetryAt = now() + ROLE_RETRY_MS;
    }
    userId = next.user.id;
    // The backend still checks the role on every instructor call, so the student fallback is safe.
    session = { kind: 'account', name: displayName(next.user), email: next.user.email ?? '', role: roles.get(next.user.id) ?? 'student', token: next.access_token };
    store.removeItem(SESSION_KEY);
    return session;
  }
  async function clear() {
    const { error } = await client.signOut({ scope: 'local' });
    // Offline sign-out still forgets the session on this device.
    if (error) store.removeItem(SUPABASE_STORAGE_KEY);
    session = null; userId = null; recovering = false;
    // Signing in again asks for the role afresh, so a promotion shows without reloading the page.
    roles.clear();
    store.removeItem(SESSION_KEY);
  }
  // The shell's own calls set state directly; events cover refreshes, other tabs, and links.
  const own = async work => { busy++; try { return await work(); } finally { busy--; } };
  async function sync(event, next) {
    // A recovery link can land while the session is still being restored; keep the flag either way.
    if (event === 'PASSWORD_RECOVERY') recovering = true;
    if (event === 'INITIAL_SESSION' || busy) return;
    if (!next) {
      if (session?.kind === 'account') { session = null; userId = null; recovering = false; roles.clear(); emit(); }
      return;
    }
    if (next.user.id === userId) session = { ...session, name: displayName(next.user), token: next.access_token };
    else try { await adopt(next); } catch { return; }
    emit();
    retryRole();
  }
  client.onAuthStateChange((event, next) => { setTimeout(() => sync(event, next), 0); });

  const ready = own(async () => {
    const { error } = await client.initialize();
    if (error?.name === 'AuthImplicitGrantRedirectError') linkError = LINK_ERROR;
    const { data } = await client.getSession();
    if (data?.session) {
      try { await adopt(data.session); } catch { await clear(); }
    }
  }).catch(() => {});

  return {
    preview: false,
    ready,
    get recovering() { return recovering; },
    /** A failed email link, reported once. */
    get linkError() { const message = linkError; linkError = ''; return message; },
    current: () => { retryRole(); return session; },
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    signIn: ({ email, password }) => own(async () => {
      const { data, error } = await client.signInWithPassword({ email: email.trim(), password });
      if (error) throw fail(error);
      return adopt(data.session);
    }),
    /** Resolves null when the project requires email confirmation first. */
    signUp: ({ name, email, password }) => own(async () => {
      const { data, error } = await client.signUp({ email: email.trim(), password,
        options: { data: { display_name: name.trim() }, emailRedirectTo: redirectTo() } });
      if (error) throw fail(error);
      if (data.session) return adopt(data.session);
      // With confirmations on, Auth hides existing accounts behind a user with no identities.
      if (Array.isArray(data.user?.identities) && !data.user.identities.length) throw userError(AUTH_MESSAGES.user_already_exists);
      return null;
    }),
    // Guests never contact Supabase; their progress stays in this browser.
    async continueAsGuest() {
      session = { kind: 'guest', name: 'Guest' };
      store.setItem(SESSION_KEY, JSON.stringify(session));
      return session;
    },
    async requestPasswordReset({ email }) {
      const { error } = await client.resetPasswordForEmail(email.trim(), { redirectTo: redirectTo() });
      if (error) throw fail(error);
    },
    updatePassword: ({ password }) => own(async () => {
      const { data, error } = await client.updateUser({ password });
      if (error) throw fail(error);
      recovering = false;
      if (data?.user && session?.kind === 'account') session = { ...session, name: displayName(data.user) };
      return session;
    }),
    signOut: () => own(async () => {
      if (session?.kind === 'account') await clear();
      else { session = null; store.removeItem(SESSION_KEY); }
    })
  };
}

/** Guests keep the original device-wide key, so existing local progress stays theirs. */
export function progressStorageKey(session) {
  return session?.kind === 'account' ? `${PROGRESS_KEY}:${String(session.email).toLowerCase()}` : PROGRESS_KEY;
}

/** Maps a location hash to the view to show and, when signed out, the view to return to. */
export function resolveRoute(hash, session, routes) {
  const requested = String(hash ?? '').replace(/^#\/?/, '');
  const authRoute = AUTH_ROUTES.includes(requested);
  let known = routes.includes(requested) && !authRoute ? requested : 'home';
  // The screen is hidden from students; the backend enforces the role on every write.
  if (known === 'author' && session && session.role !== 'instructor') known = 'home';
  if (session) return { view: known };
  return authRoute ? { view: requested } : { view: 'login', next: known };
}
