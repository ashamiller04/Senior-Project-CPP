// Optional guided-step recording (docs/guided-step-api.md). Build-time constants
// come from esbuild `define`; when the base URL is empty the app makes no requests.
/* global __MEMORY_MAPPER_API__, __MEMORY_MAPPER_ANON_KEY__, __MEMORY_MAPPER_TOKEN__ */
const configured = {
  base: typeof __MEMORY_MAPPER_API__ === 'string' ? __MEMORY_MAPPER_API__ : '',
  anonKey: typeof __MEMORY_MAPPER_ANON_KEY__ === 'string' ? __MEMORY_MAPPER_ANON_KEY__ : '',
  token: typeof __MEMORY_MAPPER_TOKEN__ === 'string' ? __MEMORY_MAPPER_TOKEN__ : ''
};
export const GAME_ID = 'memory-map';
export const levelIdFor = lessonId => `guided-${lessonId}`;
export const lessonIdFor = levelId => levelId.replace(/^guided-/, '');

function newSubmissionId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  // Fallback for non-secure contexts; still a random version-4 UUID shape.
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Creates a client. `config.base` empty means offline: every call resolves
 * locally without touching the network. `onStatus` receives
 * 'offline' | 'saving' | 'saved' | 'failed'.
 */
export function createApiClient({ base = configured.base, anonKey = configured.anonKey, token: initialToken = configured.token,
  fetchImpl = (...args) => globalThis.fetch(...args), onStatus = () => {}, onProgress = () => {},
  retryDelays = [1000, 3000], wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const online = !!base;
  // `session` counts token changes, so work started for one account never lands on the next.
  let token = initialToken, session = 0;
  const root = base.replace(/\/+$/, '');
  const headers = (bearer = token) => ({ 'Content-Type': 'application/json',
    ...(anonKey ? { apikey: anonKey } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) });
  let queue = Promise.resolve(), pending = 0, lastFailed = false;
  // Without a user token (a guest) nothing is recorded, so progress stays in this browser.
  const idle = () => onStatus(online && token ? 'saved' : 'offline');
  idle();

  async function post(body, bearer) {
    // The same submissionId and token are reused for every transport retry of one move.
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetchImpl(`${root}/submissions`, { method: 'POST', headers: headers(bearer), body: JSON.stringify(body) });
        if (response.ok) return await response.json().catch(() => ({}));
        const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        if (!retryable || attempt >= retryDelays.length) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      } catch (error) {
        if (error.status || attempt >= retryDelays.length) throw error;
      }
      await wait(retryDelays[attempt]);
    }
  }

  // Instructor calls report failures to the person who asked, so they read the server's message.
  async function instructor(path, body) {
    let response;
    try {
      response = await fetchImpl(`${root}${path}`, body === undefined ? { headers: headers() } : { method: 'POST', headers: headers(), body: JSON.stringify(body) });
    } catch { throw new Error('The server could not be reached. Your level was not saved.'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || `The server answered with an error (${response.status}).`);
    return data;
  }

  return {
    online,
    /** A signed-in session replaces the build-time token; signing out restores it. */
    setToken(next) {
      const value = next ?? initialToken;
      if (value !== token) { token = value; session++; lastFailed = false; }
      if (!pending) idle();
    },
    /** Published instructor levels, in the same shape as content/puzzles.json lessons. */
    async loadLevels() {
      if (!online) return [];
      try {
        const response = await fetchImpl(`${root}/games/${GAME_ID}/levels`, { headers: headers() });
        if (!response.ok) return [];
        const data = await response.json();
        return (Array.isArray(data?.levels) ? data.levels : []).filter(level => level?.public_config?.lesson)
          .map(level => ({ ...level.public_config.lesson, id: lessonIdFor(level.id), version: level.version }));
      } catch { return []; }
    },
    async instructorLevels() { return (await instructor('/instructor/levels')).levels; },
    async saveLevel({ id, title, objective, lesson, authoring }) {
      return (await instructor(id ? `/instructor/levels/${id}/draft` : '/instructor/levels', { gameId: GAME_ID, title, objective, lesson, authoring })).level;
    },
    async publishLevel(id) { return (await instructor(`/instructor/levels/${id}/publish`, {})).level; },
    async retireLevel(id) { return (await instructor(`/instructor/levels/${id}/retire`, {})).level; },
    /** Records one deliberate guided move. Never throws; never blocks the caller. */
    recordMove({ lessonId, levelVersion, stepIndex, choice, target }) {
      if (!online || !token) return Promise.resolve(null);
      const body = { submissionId: newSubmissionId(), gameId: GAME_ID, levelId: levelIdFor(lessonId), levelVersion,
        answer: { stepIndex, choice, target } };
      const owner = session, bearer = token, stale = Symbol('stale');
      pending++; onStatus('saving');
      // Serialize so the server sees moves in the order the student made them. A move whose
      // account signed out before it started is dropped, never sent under the new token.
      const result = queue.then(() => (owner === session ? post(body, bearer) : stale)).then(response => {
        if (response === stale || owner !== session) return null;
        lastFailed = false;
        if (response?.progress) onProgress([response.progress]);
        return response;
      }, () => { if (owner === session) lastFailed = true; return null; }).finally(() => {
        pending--;
        if (!pending) { if (lastFailed) onStatus('failed'); else idle(); }
      });
      queue = result;
      return result;
    },
    async loadProgress() {
      if (!online || !token) return [];
      const owner = session;
      try {
        const response = await fetchImpl(`${root}/progress?gameId=${GAME_ID}`, { headers: headers() });
        if (!response.ok) return [];
        const data = await response.json();
        // A reply for an account that has since signed out is not applied to the current one.
        if (owner !== session) return [];
        const progress = Array.isArray(data?.progress) ? data.progress : [];
        onProgress(progress);
        return progress;
      } catch { return []; }
    }
  };
}
