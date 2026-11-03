// Sign-in state for the shell. This is a preview adapter: it checks only the format
// of what is typed, not an account. Replace it with Supabase Auth calls behind the
// same methods. Passwords are never stored.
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
    current: () => session,
    async signIn({ email }) { const address = email.trim(); return remember(previewAccount(address.split('@')[0], address)); },
    async signUp({ name, email }) { return remember(previewAccount(name.trim(), email.trim())); },
    async continueAsGuest() { return remember({ kind: 'guest', name: 'Guest' }); },
    async requestPasswordReset() {},
    async signOut() { remember(null); }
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
