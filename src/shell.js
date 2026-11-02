// Login, home, and hash routing around the game. The game starts on first entry.
/* global __MEMORY_MAPPER_PORTABLE__ */
import { createPreviewAuth, resolveRoute, validateCredentials, MIN_PASSWORD_LENGTH } from './auth.js';
import { games, PLATFORM_NAME } from './games.js';

const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
// The portable demo promises no account or server, so it opens directly on the game.
const portableBuild = typeof __MEMORY_MAPPER_PORTABLE__ === 'boolean' && __MEMORY_MAPPER_PORTABLE__;
const LAYOUT_KEY = 'memory-mapper.home-layout.v1';
const routes = ['login', 'home', ...games.filter(game => game.route).map(game => game.route)];
const titles = { login: `Sign in · ${PLATFORM_NAME}`, home: `Choose a game · ${PLATFORM_NAME}`, 'memory-mapper': 'Memory Mapper · C++ stack and heap' };
const formCopy = {
  signin: { heading: 'Welcome back', lead: 'Sign in to pick up your games where you left off.', submit: 'Sign in', pending: 'Signing in…' },
  signup: { heading: 'Create your account', lead: 'Sign up to save your progress across devices.', submit: 'Create account', pending: 'Creating account…' },
  reset: { heading: 'Reset your password', lead: 'Enter your email and we will send a reset link.', submit: 'Send reset link', pending: 'Sending…' }
};

function readLayout() {
  try { return localStorage.getItem(LAYOUT_KEY) === 'path' ? 'path' : 'cards'; } catch { return 'cards'; }
}
function saveLayout(value) { try { localStorage.setItem(LAYOUT_KEY, value); } catch { /* Storage is optional. */ } }

const memoryThumbnail = `<div class="thumb-memory" aria-hidden="true"><div class="thumb-region thumb-stack"><span>Stack</span><i>p</i></div><svg viewBox="0 0 28 10"><path d="M0 5H25M21 1l4 4-4 4"/></svg><div class="thumb-region thumb-heap"><span>Heap</span><i>8</i></div></div>`;

function gameAction(game, stats) {
  if (game.status !== 'active') return '';
  const label = stats.done >= stats.total ? 'Review' : stats.done ? 'Continue' : 'Start';
  return `<a class="link-button primary" href="#/${game.route}" aria-label="${label} ${escape(game.title)}">${label}</a>`;
}
function gameProgress(game, stats) {
  if (game.status !== 'active') return '<span class="game-tag">Planned</span>';
  return `<div class="game-progress"><span>${stats.done} of ${stats.total} exercises complete</span><progress value="${stats.done}" max="${stats.total}"></progress></div>`;
}
function renderCards(progress) {
  return `<ul class="game-grid">${games.map(game => {
    const stats = progress[game.id];
    return `<li class="game-card ${game.status}" data-game="${game.id}"><div class="game-thumb">${game.thumbnail === 'memory' ? memoryThumbnail : '<span class="thumb-empty" aria-hidden="true"></span>'}</div><div class="game-body"><h2>${escape(game.title)}</h2><p>${escape(game.description)}</p>${gameProgress(game, stats)}</div><div class="game-action">${gameAction(game, stats)}</div></li>`;
  }).join('')}</ul>`;
}
function renderPath(progress) {
  return `<ol class="game-path">${games.map((game, index) => {
    const stats = progress[game.id];
    return `<li class="path-stop ${game.status}" data-game="${game.id}"><span class="path-node" aria-hidden="true">${index + 1}</span><div class="path-card"><div class="game-body"><h2>${escape(game.title)}</h2><p>${escape(game.description)}</p>${gameProgress(game, stats)}</div><div class="game-action">${gameAction(game, stats)}</div></div></li>`;
  }).join('')}</ol>`;
}

export function startShell({ onEnterGame, getProgress }) {
  if (portableBuild) {
    $('all-games').hidden = true;
    $('game-view').hidden = false;
    onEnterGame();
    return;
  }
  const auth = createPreviewAuth();
  let next = 'home', mode = 'signin', layout = readLayout(), gameStarted = false, firstRoute = true;
  $('auth-preview').hidden = !auth.preview;

  function renderHome() {
    const session = auth.current();
    $('home-user-name').textContent = session.name;
    $('home-user-note').textContent = session.kind === 'guest' ? 'Progress stays on this device' : session.email;
    $('sign-out').textContent = session.kind === 'guest' ? 'Sign in' : 'Sign out';
    for (const button of document.querySelectorAll('[data-layout]')) {
      const active = button.dataset.layout === layout;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', active);
    }
    const progress = getProgress();
    $('home-games').innerHTML = layout === 'path' ? renderPath(progress) : renderCards(progress);
  }

  function apply() {
    const route = resolveRoute(location.hash, auth.current(), routes);
    if (route.next) next = route.next;
    const hash = `#/${route.view}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    $('login-view').hidden = route.view !== 'login';
    $('home-view').hidden = route.view !== 'home';
    $('game-view').hidden = route.view !== 'memory-mapper';
    $('skip-link').hidden = route.view !== 'memory-mapper';
    document.title = titles[route.view];
    if (route.view === 'home') renderHome();
    if (route.view === 'memory-mapper' && !gameStarted) { gameStarted = true; onEnterGame(); }
    // Announce view changes to assistive technology without stealing focus on page load.
    if (!firstRoute) {
      const heading = route.view === 'login' ? $('auth-heading') : route.view === 'home' ? $('home-heading') : $('title');
      heading.tabIndex = -1; heading.focus({ preventScroll: true }); window.scrollTo(0, 0);
    }
    firstRoute = false;
  }
  function go(view) {
    const hash = `#/${view}`;
    if (location.hash === hash) apply(); else location.hash = hash;
  }

  function fieldInputs() { return { name: $('auth-name'), email: $('auth-email'), password: $('auth-password') }; }
  function showErrors(errors) {
    for (const [field, input] of Object.entries(fieldInputs())) {
      const message = $(`auth-${field}-error`), text = errors[field] || '';
      message.textContent = text; message.hidden = !text;
      if (text) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    }
  }
  function showStatus(kind, text) {
    const status = $('auth-status');
    status.textContent = text; status.hidden = !text; status.className = `auth-status ${kind}`;
  }
  function setMode(value, { focus = true } = {}) {
    mode = value;
    const copy = formCopy[mode];
    $('auth-heading').textContent = copy.heading;
    $('auth-lead').textContent = copy.lead;
    $('auth-submit').textContent = copy.submit;
    $('auth-name-field').hidden = mode !== 'signup';
    $('auth-password-field').hidden = mode === 'reset';
    $('auth-forgot').hidden = mode !== 'signin';
    $('auth-password-hint').hidden = mode !== 'signup';
    $('auth-password-hint').textContent = `At least ${MIN_PASSWORD_LENGTH} characters.`;
    $('auth-password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    $('auth-tabs').hidden = mode === 'reset';
    $('auth-back').hidden = mode !== 'reset';
    $('auth-guest-group').hidden = mode === 'reset';
    for (const button of document.querySelectorAll('[data-auth-mode]')) {
      const active = button.dataset.authMode === mode;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', active);
    }
    showErrors({}); showStatus('', '');
    if (focus) (mode === 'signup' ? $('auth-name') : $('auth-email')).focus();
  }

  $('auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    if ($('auth-submit').disabled) return;
    const values = { name: $('auth-name').value, email: $('auth-email').value, password: $('auth-password').value };
    const errors = validateCredentials(mode, values);
    showErrors(errors); showStatus('', '');
    const firstInvalid = ['name', 'email', 'password'].find(field => errors[field]);
    if (firstInvalid) { fieldInputs()[firstInvalid].focus(); return; }
    $('auth-submit').disabled = true; $('auth-submit').textContent = formCopy[mode].pending;
    try {
      if (mode === 'reset') {
        await auth.requestPasswordReset(values);
        showStatus('info', auth.preview ? 'Preview build: no email was sent. Password reset will work once accounts are connected.' : `If an account exists for ${values.email.trim()}, a reset link is on its way.`);
        return;
      }
      await (mode === 'signup' ? auth.signUp(values) : auth.signIn(values));
      $('auth-password').value = '';
      go(next);
    } catch {
      showStatus('error', 'We could not reach the sign-in service. Check your connection and try again.');
    } finally {
      $('auth-submit').disabled = false; $('auth-submit').textContent = formCopy[mode].submit;
    }
  });
  $('auth-toggle-password').addEventListener('click', () => {
    const show = $('auth-password').type === 'password';
    $('auth-password').type = show ? 'text' : 'password';
    $('auth-toggle-password').textContent = show ? 'Hide' : 'Show';
    $('auth-toggle-password').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
  $('auth-tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-auth-mode]');
    if (button && button.dataset.authMode !== mode) setMode(button.dataset.authMode);
  });
  $('auth-forgot').addEventListener('click', () => setMode('reset'));
  $('auth-back').addEventListener('click', () => setMode('signin'));
  $('auth-guest').addEventListener('click', async () => { await auth.continueAsGuest(); go(next); });
  $('sign-out').addEventListener('click', async () => {
    await auth.signOut();
    next = 'home';
    $('auth-form').reset();
    setMode('signin', { focus: false });
    go('login');
  });
  $('home-layout').addEventListener('click', event => {
    const button = event.target.closest('[data-layout]');
    if (!button) return;
    layout = button.dataset.layout; saveLayout(layout); renderHome();
  });
  window.addEventListener('hashchange', apply);
  setMode('signin', { focus: false });
  apply();
}
