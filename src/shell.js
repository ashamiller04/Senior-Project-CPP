// Login, home, and hash routing around the game. The game starts on first entry.
/* global __MEMORY_MAPPER_PORTABLE__ */
import { AUTH_ROUTES, createPreviewAuth, progressStorageKey, resolveRoute, validateCredentials } from './auth.js';
import { games, PLATFORM_NAME } from './games.js';
import { createLoginCode } from './login-code.js';

const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
// The portable demo promises no account or server, so it opens directly on the game.
const portableBuild = typeof __MEMORY_MAPPER_PORTABLE__ === 'boolean' && __MEMORY_MAPPER_PORTABLE__;
const LAYOUT_KEY = 'memory-mapper.home-layout.v1';
const routes = [...AUTH_ROUTES, 'home', 'author', ...games.filter(game => game.route).map(game => game.route)];
const titles = {
  login: `Sign in · ${PLATFORM_NAME}`, signup: `Create account · ${PLATFORM_NAME}`, reset: `Reset password · ${PLATFORM_NAME}`,
  home: `Choose a puzzle · ${PLATFORM_NAME}`, 'memory-mapper': 'Memory Mapper · C++ stack and heap',
  author: `Create a level · ${PLATFORM_NAME}`
};
const authViews = {
  login: { mode: 'signin', pending: 'Signing in…', preview: 'Preview build: accounts are not connected yet, so any valid email and password will continue. Your password is not stored or sent. Sign in as instructor@ufl.edu to try creating levels.' },
  signup: { mode: 'signup', pending: 'Creating account…', preview: 'Preview build: no account is created. Your password is not stored or sent.' },
  reset: { mode: 'reset', pending: 'Sending…', preview: 'Preview build: no reset email is sent.' }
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
  if (game.status !== 'active') return '';
  return `<div class="game-progress"><span>${stats.done} of ${stats.total} exercises complete</span><progress value="${stats.done}" max="${stats.total}"></progress></div>`;
}
function renderCards(progress) {
  return `<ul class="game-grid">${games.map(game => {
    const stats = progress[game.id];
    return `<li class="game-card ${game.status}" data-game="${game.id}"><div class="game-thumb">${game.thumbnail === 'memory' ? memoryThumbnail : ''}</div><div class="game-body"><h2>${escape(game.title)}</h2><p>${escape(game.description)}</p>${gameProgress(game, stats)}</div><div class="game-action">${gameAction(game, stats)}</div></li>`;
  }).join('')}</ul>`;
}
function renderPath(progress) {
  return `<ol class="game-path">${games.map((game, index) => {
    const stats = progress[game.id];
    return `<li class="path-stop ${game.status}" data-game="${game.id}"><span class="path-node" aria-hidden="true">${index + 1}</span><div class="path-card"><div class="game-body"><h2>${escape(game.title)}</h2><p>${escape(game.description)}</p>${gameProgress(game, stats)}</div><div class="game-action">${gameAction(game, stats)}</div></div></li>`;
  }).join('')}</ol>`;
}

export function startShell({ onEnterGame, onEnterAuthor, onSession = () => {}, onSessionChange, getProgress }) {
  if (portableBuild) {
    // No accounts in the portable demo, so level creation is simply open and stays in this browser.
    $('all-games').hidden = true;
    const showPortable = view => {
      $('game-view').hidden = view !== 'memory-mapper';
      $('author-view').hidden = view !== 'author';
      if (view === 'author') onEnterAuthor();
    };
    $('create-level').hidden = false;
    $('create-level').addEventListener('click', () => showPortable('author'));
    $('game-view').hidden = false;
    onEnterGame();
    return { go: view => showPortable(view === 'home' ? 'memory-mapper' : view) };
  }
  const auth = createPreviewAuth();
  let next = 'home', layout = readLayout(), gameStarted = false, firstRoute = true, currentView = null;
  const formFor = view => $(`${authViews[view].mode}-form`);
  const loginCode = createLoginCode($('login-code'), $('login-code-result'), () => Boolean(document.activeElement?.closest('.login-card input')));

  // Each account sees its own progress, and the game restarts for the new owner.
  function sessionChanged() {
    onSessionChange(progressStorageKey(auth.current()));
    gameStarted = false;
  }

  function renderHome() {
    const session = auth.current();
    $('home-user-name').textContent = session.name;
    $('home-user-note').textContent = session.kind === 'guest' ? 'Progress stays on this device' : session.email;
    $('sign-out').textContent = session.kind === 'guest' ? 'Sign in' : 'Sign out';
    $('home-create-level').hidden = session.role !== 'instructor';
    for (const button of document.querySelectorAll('[data-layout]')) {
      const active = button.dataset.layout === layout;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', active);
    }
    const progress = getProgress();
    $('home-games').innerHTML = layout === 'path' ? renderPath(progress) : renderCards(progress);
  }

  function showErrors(form, errors) {
    const { mode } = form.dataset;
    for (const input of form.querySelectorAll('input')) {
      const message = $(`${mode}-${input.name}-error`), text = errors[input.name] || '';
      message.textContent = text; message.hidden = !text;
      if (text) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    }
    // The error replaces the hint, so the rule never appears twice.
    const hint = $(`${mode}-password-hint`);
    if (hint) hint.hidden = Boolean(errors.password);
  }
  function hidePassword(form) {
    const input = form.elements.password;
    if (!input) return;
    input.value = ''; input.type = 'password';
    const toggle = form.querySelector('.password-toggle');
    toggle.textContent = 'Show'; toggle.setAttribute('aria-label', 'Show password');
  }
  function resetAuthViews() {
    for (const view of AUTH_ROUTES) {
      const form = formFor(view);
      hidePassword(form); showErrors(form, {});
      const status = $(`${form.dataset.mode}-status`);
      if (status) { status.textContent = ''; status.hidden = true; }
    }
    $('reset-form').hidden = false; $('reset-done').hidden = true;
  }

  function apply() {
    onSession(auth.current());
    const route = resolveRoute(location.hash, auth.current(), routes);
    if (route.next) next = route.next;
    const hash = `#/${route.view}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    const authView = AUTH_ROUTES.includes(route.view);
    if (route.view !== currentView) {
      // An email typed on one form follows the student to the next one.
      const email = AUTH_ROUTES.includes(currentView) ? formFor(currentView).elements.email.value : '';
      resetAuthViews();
      if (authView && email && !formFor(route.view).elements.email.value) formFor(route.view).elements.email.value = email;
    }
    currentView = route.view;
    $('login-view').hidden = !authView;
    if (authView) loginCode.start(); else loginCode.stop();
    for (const view of AUTH_ROUTES) $(`auth-${view}`).hidden = view !== route.view;
    if (authView) {
      $('auth-guest-group').hidden = route.view === 'reset';
      $('auth-preview').hidden = !auth.preview;
      $('auth-preview').textContent = authViews[route.view].preview;
    }
    $('home-view').hidden = route.view !== 'home';
    $('game-view').hidden = route.view !== 'memory-mapper';
    $('author-view').hidden = route.view !== 'author';
    if (route.view === 'author') onEnterAuthor();
    $('skip-link').hidden = route.view !== 'memory-mapper';
    document.title = titles[route.view];
    if (route.view === 'home') renderHome();
    if (route.view === 'memory-mapper' && !gameStarted) { gameStarted = true; onEnterGame(); }
    // Announce view changes to assistive technology without stealing focus on page load.
    if (!firstRoute) {
      const heading = authView ? $(`auth-${route.view}-heading`) : route.view === 'home' ? $('home-heading') : route.view === 'author' ? $('author-heading') : $('title');
      heading.tabIndex = -1; heading.focus({ preventScroll: true }); window.scrollTo(0, 0);
    }
    firstRoute = false;
  }
  function go(view) {
    const hash = `#/${view}`;
    if (location.hash === hash) apply(); else location.hash = hash;
  }

  for (const view of AUTH_ROUTES) {
    const form = formFor(view), { mode } = form.dataset, submit = form.querySelector('[type="submit"]');
    const values = () => Object.fromEntries(new FormData(form));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const entered = values(), errors = validateCredentials(mode, entered);
      showErrors(form, errors);
      const status = $(`${mode}-status`);
      if (status) { status.textContent = ''; status.hidden = true; }
      const firstInvalid = [...form.querySelectorAll('input')].find(input => errors[input.name]);
      if (firstInvalid) { firstInvalid.focus(); return; }
      const label = submit.textContent;
      submit.disabled = true; submit.textContent = authViews[view].pending;
      try {
        if (mode === 'reset') {
          await auth.requestPasswordReset(entered);
          const address = entered.email.trim();
          $('reset-done').textContent = auth.preview ? `Preview build: no email was sent to ${address}. Password reset will work once accounts are connected.` : `If an account exists for ${address}, a reset link is on its way.`;
          form.hidden = true; $('reset-done').hidden = false; $('auth-preview').hidden = true;
          $('reset-done').focus();
          return;
        }
        await (mode === 'signup' ? auth.signUp(entered) : auth.signIn(entered));
        sessionChanged();
        go(next);
      } catch {
        status.textContent = 'We could not reach the sign-in service. Check your connection and try again.';
        status.hidden = false;
      } finally {
        submit.disabled = false; submit.textContent = label;
      }
    });
    // Clear an error as soon as the field is fixed; new errors still wait for submit.
    form.addEventListener('input', event => {
      if (event.target.getAttribute('aria-invalid') !== 'true') return;
      if (!validateCredentials(mode, values())[event.target.name]) {
        const remaining = {};
        for (const input of form.querySelectorAll('input[aria-invalid="true"]')) if (input !== event.target) remaining[input.name] = $(`${mode}-${input.name}-error`).textContent;
        showErrors(form, remaining);
      }
    });
    form.querySelector('.password-toggle')?.addEventListener('click', event => {
      const input = form.elements.password, show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      event.target.textContent = show ? 'Hide' : 'Show';
      event.target.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  }
  $('auth-guest').addEventListener('click', async () => { await auth.continueAsGuest(); sessionChanged(); go(next); });
  $('sign-out').addEventListener('click', async () => {
    await auth.signOut();
    sessionChanged();
    next = 'home';
    for (const view of AUTH_ROUTES) formFor(view).reset();
    go('login');
  });
  $('home-layout').addEventListener('click', event => {
    const button = event.target.closest('[data-layout]');
    if (!button) return;
    layout = button.dataset.layout; saveLayout(layout); renderHome();
  });
  window.addEventListener('hashchange', apply);
  sessionChanged();
  apply();
  return { go };
}
