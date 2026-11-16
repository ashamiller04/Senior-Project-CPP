// Login, home, and hash routing around the game. The game starts on first entry.
import { AUTH_ROUTES, createAuth, progressStorageKey, resolveRoute, validateCredentials } from './auth.js';
import { activeGames, gameForRoute, games, PLATFORM_NAME } from './games.js';
import { treasureAsset } from './treasure-assets.js';
import { createLoginCode } from './login-code.js';
import { escapeHtml, LEADERBOARD_ANON_KEY, LEADERBOARD_DEMO_TOKEN, LEADERBOARD_ROOT, loadLeaderboard, renderLeaderboard } from './leaderboard.js';

const $ = id => document.getElementById(id);
const escape = escapeHtml;
const TAB_KEY = 'memory-mapper.home-tab.v1';
const routes = [...AUTH_ROUTES, 'home', 'author', ...games.filter(game => game.route).map(game => game.route)];
const titles = {
  login: `Sign in · ${PLATFORM_NAME}`, signup: `Create account · ${PLATFORM_NAME}`, reset: `Reset password · ${PLATFORM_NAME}`,
  home: `Choose a puzzle · ${PLATFORM_NAME}`,
  author: `Create a level · ${PLATFORM_NAME}`, password: `Set a new password · ${PLATFORM_NAME}`
};
const authViews = {
  login: { mode: 'signin', pending: 'Signing in…', preview: 'Preview build: accounts are not connected yet, so any valid email and password will continue. Your password is not stored or sent. Sign in as instructor@ufl.edu to try creating levels.' },
  signup: { mode: 'signup', pending: 'Creating account…', preview: 'Preview build: no account is created. Your password is not stored or sent.' },
  reset: { mode: 'reset', pending: 'Sending…', preview: 'Preview build: no reset email is sent.' },
  // Shown only after a reset link signs the student in; it has no route of its own.
  password: { mode: 'update', pending: 'Saving…', preview: '' }
};
const AUTH_FORMS = [...AUTH_ROUTES, 'password'];
const NETWORK_ERROR = 'We could not reach the sign-in service. Check your connection and try again.';

// An old saved value (such as the removed 'path' layout) falls back to Puzzles.
function readTab() {
  try { return localStorage.getItem(TAB_KEY) === 'leaderboard' ? 'leaderboard' : 'puzzles'; } catch { return 'puzzles'; }
}
function saveTab(value) { try { localStorage.setItem(TAB_KEY, value); } catch { /* Storage is optional. */ } }

const thumbnails = {
  memory: () => `<div class="thumb-memory" aria-hidden="true"><div class="thumb-region thumb-stack"><span>Stack</span><i>p</i></div><svg viewBox="0 0 28 10"><path d="M0 5H25M21 1l4 4-4 4"/></svg><div class="thumb-region thumb-heap"><span>Heap</span><i>8</i></div></div>`,
  treasure: () => `<div class="thumb-treasure" aria-hidden="true"><div class="thumb-region thumb-pointer"><span>map</span><i>&amp;chest_1</i></div><svg viewBox="0 0 28 10"><path d="M0 5H25M21 1l4 4-4 4"/></svg><img src="${treasureAsset('thumb-chest.webp')}" alt="" width="200" height="123"></div>`,
  leaks: () => `<div class="thumb-leaks" aria-hidden="true"><div class="thumb-code"><div class="thumb-tab"><span>main.cpp</span></div><div class="thumb-line"><b>1</b><u></u><code><span class="tok-type">int</span>* p = <span class="tok-keyword">new</span> <span class="tok-type">int</span>(<span class="tok-number">8</span>);</code></div><div class="thumb-line"><b>2</b><u></u><code><span class="tok-function">use</span>(p);</code></div><div class="thumb-line added"><b>3</b><u>+</u><code><span class="tok-keyword">delete</span> p;</code></div></div><div class="thumb-result"><svg viewBox="0 0 12 12"><path d="M2 6.5l3 3 5-6.5"/></svg>0 leaks</div></div>`
};

function gameAction(game, stats) {
  if (game.status !== 'active') return '';
  const label = stats.done >= stats.total ? 'Review' : stats.done ? 'Continue' : 'Start';
  return `<a class="link-button primary" href="#/${game.route}" aria-label="${label} ${escape(game.title)}">${label}</a>`;
}
function gameProgress(game, stats) {
  if (game.status !== 'active') return '';
  return `<div class="game-progress"><span>${stats.done} of ${stats.total} ${game.unit} complete</span><progress value="${stats.done}" max="${stats.total}"></progress></div>`;
}
function renderCards(progress) {
  return `<ul class="game-grid">${games.map(game => {
    const stats = progress[game.id];
    return `<li class="game-card ${game.status}" data-game="${game.id}"><div class="game-thumb">${thumbnails[game.thumbnail]?.() ?? ''}</div><div class="game-body"><h2>${escape(game.title)}</h2><p>${escape(game.description)}</p>${gameProgress(game, stats)}</div><div class="game-action">${gameAction(game, stats)}</div></li>`;
  }).join('')}</ul>`;
}
/**
 * `gameHandlers` maps each active game's ID (games.js) to { enter(), sessionChanged(progressKey), progress() → { done, total } }.
 * A game's enter() runs on its first visit after each sign-in.
 */
export function startShell({ gameHandlers, onEnterAuthor, onSession = () => {} }) {
  const auth = createAuth();
  const startedGames = new Set();
  let next = 'home', tab = readTab(), board = { token: null, status: 'loading' }, firstRoute = true, currentView = null, started = false, owner = null, recovering = false, role = null;
  const formFor = view => $(`${authViews[view].mode}-form`);
  const loginCode = createLoginCode($('login-code'), $('login-code-result'), () => Boolean(document.activeElement?.closest('.login-card input')));

  // Each account sees its own progress, and the game restarts for the new owner.
  function sessionChanged() {
    // The token goes first so the new owner's progress loads with it.
    onSession(auth.current());
    owner = progressStorageKey(auth.current());
    for (const game of activeGames) gameHandlers[game.id].sessionChanged(owner);
    startedGames.clear();
  }

  function renderHome() {
    const session = auth.current();
    $('home-user-name').textContent = session.name;
    $('home-user-note').textContent = session.kind === 'guest' ? 'Progress stays on this device' : session.email;
    $('sign-out').textContent = session.kind === 'guest' ? 'Sign in' : 'Sign out';
    $('home-create-level').hidden = session.role !== 'instructor';
    for (const button of document.querySelectorAll('[data-tab]')) {
      const active = button.dataset.tab === tab;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', active);
    }
    $('home-heading').textContent = tab === 'leaderboard' ? 'Leaderboard' : 'Choose a puzzle';
    if (tab === 'leaderboard') { renderBoard(); return; }
    const progress = Object.fromEntries(activeGames.map(game => [game.id, gameHandlers[game.id].progress()]));
    $('home-games').innerHTML = renderCards(progress);
  }

  // Refetches on each home visit or tab click so new completions show; the last rows stay up meanwhile.
  function renderBoard() {
    const session = auth.current(), token = session?.token || (session?.kind === 'account' ? LEADERBOARD_DEMO_TOKEN : '');
    if (LEADERBOARD_ROOT && token && (board.token !== token || board.stale)) {
      const keep = board.token === token && board.status === 'ready';
      const mine = keep ? { token, status: 'ready', data: board.data } : { token, status: 'loading' };
      board = mine;
      loadLeaderboard({ root: LEADERBOARD_ROOT, token, anonKey: LEADERBOARD_ANON_KEY })
        .then(data => { mine.status = 'ready'; mine.data = data; }, () => { mine.status = 'error'; })
        .finally(() => { if (board === mine && tab === 'leaderboard' && currentView === 'home') renderBoard(); });
    }
    const state = !LEADERBOARD_ROOT ? { status: 'offline' } : !token ? { status: 'guest' } : board;
    const shortTitles = Object.fromEntries(games.map(game => [game.id, game.shortTitle ?? game.title]));
    $('home-games').innerHTML = renderLeaderboard(state, { shortTitles, instructor: session?.role === 'instructor' || session?.role === 'admin' });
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
  function showStatus(status, text, kind = 'error') {
    status.textContent = text; status.hidden = !text;
    status.classList.toggle('error', kind === 'error'); status.classList.toggle('info', kind === 'info');
    status.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  }
  function resetAuthViews() {
    for (const view of AUTH_FORMS) {
      const form = formFor(view);
      hidePassword(form); showErrors(form, {});
      const status = $(`${form.dataset.mode}-status`);
      if (status) showStatus(status, '');
    }
    $('reset-form').hidden = false; $('reset-done').hidden = true;
  }

  function apply() {
    if (!started) return;
    recovering = auth.recovering;
    role = auth.current()?.role ?? null;
    onSession(auth.current());
    // A reset link signs the student in; they choose a new password before anything else.
    const route = auth.recovering && auth.current()?.kind === 'account' ? { view: 'password' } : resolveRoute(location.hash, auth.current(), routes);
    if (route.next) next = route.next;
    const hash = `#/${route.view}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    const authView = AUTH_FORMS.includes(route.view);
    if (route.view !== currentView) {
      // An email typed on one form follows the student to the next one.
      const email = AUTH_ROUTES.includes(currentView) ? formFor(currentView).elements.email.value : '';
      resetAuthViews();
      if (AUTH_ROUTES.includes(route.view) && email && !formFor(route.view).elements.email.value) formFor(route.view).elements.email.value = email;
    }
    currentView = route.view;
    $('login-view').hidden = !authView;
    if (authView) loginCode.start(); else loginCode.stop();
    for (const view of AUTH_FORMS) $(`auth-${view}`).hidden = view !== route.view;
    if (authView) {
      $('auth-guest-group').hidden = route.view === 'reset' || route.view === 'password';
      $('auth-preview').hidden = !auth.preview || !authViews[route.view].preview;
      $('auth-preview').textContent = authViews[route.view].preview;
    }
    $('home-view').hidden = route.view !== 'home';
    const game = gameForRoute(route.view);
    for (const item of activeGames) $(item.view).hidden = item !== game;
    $('author-view').hidden = route.view !== 'author';
    if (route.view === 'author') onEnterAuthor();
    $('skip-link').hidden = !game;
    if (game) $('skip-link').dataset.target = game.skipTo;
    document.title = game ? game.documentTitle : titles[route.view];
    if (route.view === 'home') { board.stale = true; renderHome(); }
    if (game && !startedGames.has(game.id)) { startedGames.add(game.id); gameHandlers[game.id].enter(); }
    // Announce view changes to assistive technology without stealing focus on page load.
    if (!firstRoute) {
      const heading = authView ? $(`auth-${route.view}-heading`) : route.view === 'home' ? $('home-heading') : route.view === 'author' ? $('author-heading') : $(game.heading);
      heading.tabIndex = -1; heading.focus({ preventScroll: true }); window.scrollTo(0, 0);
    }
    firstRoute = false;
  }
  function go(view) {
    const hash = `#/${view}`;
    if (location.hash === hash) apply(); else location.hash = hash;
  }

  for (const view of AUTH_FORMS) {
    const form = formFor(view), { mode } = form.dataset, submit = form.querySelector('[type="submit"]');
    const values = () => Object.fromEntries(new FormData(form));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const entered = values(), errors = validateCredentials(mode, entered);
      showErrors(form, errors);
      const status = $(`${mode}-status`);
      if (status) showStatus(status, '');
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
        if (mode === 'update') {
          await auth.updatePassword(entered);
          hidePassword(form);
          go('home');
          return;
        }
        const session = await (mode === 'signup' ? auth.signUp(entered) : auth.signIn(entered));
        if (!session) {
          hidePassword(form);
          showStatus(status, `Check ${entered.email.trim()} for a link to confirm your account, then sign in.`, 'info');
          return;
        }
        sessionChanged();
        go(next);
      } catch (error) {
        showStatus(status, error?.userMessage || NETWORK_ERROR);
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
    await auth.signOut().catch(() => {});
    sessionChanged();
    next = 'home';
    for (const view of AUTH_ROUTES) formFor(view).reset();
    go('login');
  });
  $('home-layout').addEventListener('click', event => {
    const button = event.target.closest('[data-tab]');
    if (!button) return;
    tab = button.dataset.tab; saveTab(tab); board.stale = true; renderHome();
  });
  $('home-games').addEventListener('click', event => {
    if (!event.target.closest('[data-board-retry]')) return;
    board = { token: null, status: 'loading' }; renderBoard();
  });
  // The hash holds the route, so the skip link moves focus instead of following its href.
  $('skip-link').addEventListener('click', event => {
    event.preventDefault();
    $(event.currentTarget.dataset.target)?.focus();
  });
  window.addEventListener('hashchange', apply);
  // Token refreshes reach the API; a sign-out elsewhere or a reset link changes the view.
  auth.onChange(session => {
    if (!started) return;
    onSession(session);
    const key = progressStorageKey(session);
    // A role that loads late (after a failed lookup) re-renders home, so Create a level appears.
    if (key === owner && auth.recovering === recovering && (session?.role ?? null) === role) return;
    if (key !== owner) sessionChanged();
    apply();
  });
  // Routing waits for a saved session to be restored, so a signed-in student never sees login.
  auth.ready.then(() => {
    started = true;
    sessionChanged();
    apply();
    const linkError = auth.linkError;
    if (linkError && currentView === 'login') showStatus($('signin-status'), linkError);
  });
  return { go, refreshHome: () => { if (currentView === 'home') renderHome(); } };
}
