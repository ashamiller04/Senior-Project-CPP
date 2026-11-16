// Home-page leaderboard: one GET to the game API and the table markup. Contract: backend/API.md.
// Reads the same build-time constants as api.js; an empty base URL means the offline preview build.
/* global __MEMORY_MAPPER_API__, __MEMORY_MAPPER_ANON_KEY__, __MEMORY_MAPPER_TOKEN__ */
export const LEADERBOARD_ROOT = typeof __MEMORY_MAPPER_API__ === 'string' ? __MEMORY_MAPPER_API__.replace(/\/+$/, '') : '';
export const LEADERBOARD_ANON_KEY = typeof __MEMORY_MAPPER_ANON_KEY__ === 'string' ? __MEMORY_MAPPER_ANON_KEY__ : '';
// The local demo server's student token, used like api.js does for preview accounts; empty in hosted builds.
export const LEADERBOARD_DEMO_TOKEN = typeof __MEMORY_MAPPER_TOKEN__ === 'string' ? __MEMORY_MAPPER_TOKEN__ : '';

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));

/** Resolves to { games, entries, you }; rejects when the request fails or the answer is not usable. */
export async function loadLeaderboard({ root, token, anonKey, fetchImpl = (...args) => globalThis.fetch(...args) }) {
  const headers = { ...(anonKey ? { apikey: anonKey } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const response = await fetchImpl(`${String(root).replace(/\/+$/, '')}/leaderboard`, { headers });
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  const data = await response.json();
  if (!data || !Array.isArray(data.games) || !Array.isArray(data.entries)) throw new Error('Unexpected leaderboard response');
  return { games: data.games, entries: data.entries, you: data.you ?? null };
}

const MESSAGES = {
  offline: 'The leaderboard needs the online version.',
  guest: 'Sign in to see the leaderboard.',
  loading: 'Loading…',
  empty: 'No exercises completed yet.'
};

/**
 * `state` is { status: 'offline' | 'guest' | 'loading' | 'error' | 'ready', data? }.
 * `shortTitles` maps a game ID to its column heading; `instructor` adds the unranked note.
 */
export function renderLeaderboard(state, { shortTitles = {}, instructor = false } = {}) {
  if (state.status === 'error') return `<p class="board-message">The leaderboard could not load. <button type="button" class="board-retry" data-board-retry>Retry</button></p>`;
  if (state.status !== 'ready') return `<p class="board-message">${MESSAGES[state.status] ?? MESSAGES.loading}</p>`;
  const { games, entries, you } = state.data;
  const note = instructor ? '<p class="board-message board-note">Instructor accounts are not ranked.</p>' : '';
  if (!entries.length && !you) return `<p class="board-message">${MESSAGES.empty}</p>${note}`;
  const count = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const row = entry => `<tr${entry.isYou ? ' class="board-you"' : ''}><td class="board-num">${count(entry.rank)}</td><th scope="row">${escapeHtml(entry.name)}${entry.isYou ? ' (you)' : ''}</th>${games.map(game => `<td class="board-num board-game">${count(entry.byGame?.[game.id])}</td>`).join('')}<td class="board-num board-total">${count(entry.total)}</td></tr>`;
  const outside = you && !entries.some(entry => entry.isYou) ? `<tr class="board-gap" aria-hidden="true"><td colspan="${games.length + 3}">…</td></tr>${row({ ...you, isYou: true })}` : '';
  return `<div class="board-wrap" tabindex="0" role="region" aria-label="Leaderboard"><table class="board"><thead><tr><th scope="col" class="board-num">Rank</th><th scope="col">Name</th>${games.map(game => `<th scope="col" class="board-num board-game">${escapeHtml(shortTitles[game.id] ?? game.title)}</th>`).join('')}<th scope="col" class="board-num">Total</th></tr></thead><tbody>${entries.map(row).join('')}${outside}</tbody></table></div>${note}`;
}
