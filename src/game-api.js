// Records answers for games other than Memory Mapper's guided moves (backend/API.md).
// Reads the same build-time constants as api.js; an empty base URL means offline.
/* global __MEMORY_MAPPER_API__, __MEMORY_MAPPER_ANON_KEY__, __MEMORY_MAPPER_TOKEN__ */
const configured = {
  base: typeof __MEMORY_MAPPER_API__ === 'string' ? __MEMORY_MAPPER_API__ : '',
  anonKey: typeof __MEMORY_MAPPER_ANON_KEY__ === 'string' ? __MEMORY_MAPPER_ANON_KEY__ : '',
  token: typeof __MEMORY_MAPPER_TOKEN__ === 'string' ? __MEMORY_MAPPER_TOKEN__ : ''
};

export function newSubmissionId(crypto = globalThis.crypto) {
  if (crypto?.randomUUID) return crypto.randomUUID();
  // Fallback for non-secure contexts; still a random version-4 UUID shape.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `onStatus` receives 'offline' | 'saving' | 'saved' | 'failed'. Calls never throw. */
export function createGameClient({ gameId, base = configured.base, anonKey = configured.anonKey, token: initialToken = configured.token,
  fetchImpl = (...args) => globalThis.fetch(...args), onStatus = () => {}, retryDelays = [1000, 3000],
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const online = !!base;
  const root = base.replace(/\/+$/, '');
  let token = initialToken, queue = Promise.resolve(), pending = 0, lastFailed = false;
  const headers = () => ({ 'Content-Type': 'application/json',
    ...(anonKey ? { apikey: anonKey } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) });
  // Without a user token (a guest) nothing is recorded, so progress stays in this browser.
  const idle = () => onStatus(online && token ? 'saved' : 'offline');
  idle();

  async function post(body) {
    // One submissionId per deliberate answer, reused for its transport retries.
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetchImpl(`${root}/submissions`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
        if (response.ok) return await response.json().catch(() => ({}));
        const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        if (!retryable || attempt >= retryDelays.length) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
      } catch (error) {
        if (error.status || attempt >= retryDelays.length) throw error;
      }
      await wait(retryDelays[attempt]);
    }
  }

  return {
    online,
    setToken(next) { token = next ?? initialToken; if (!pending) idle(); },
    /** Resolves to the server's result, or null when offline or not recorded. */
    submit({ levelId, levelVersion, answer }) {
      if (!online || !token) return Promise.resolve(null);
      const body = { submissionId: newSubmissionId(), gameId, levelId, levelVersion, answer };
      pending++; onStatus('saving');
      const result = queue.then(() => post(body)).then(response => { lastFailed = false; return response; }, () => { lastFailed = true; return null; })
        .finally(() => { pending--; if (!pending) onStatus(lastFailed ? 'failed' : 'saved'); });
      queue = result;
      return result;
    },
    /** Published levels of this game (backend/API.md PublicLevel), or [] when offline or unreachable. */
    async loadLevels() {
      if (!online) return [];
      try {
        const response = await fetchImpl(`${root}/games/${encodeURIComponent(gameId)}/levels`, { headers: headers() });
        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data?.levels) ? data.levels : [];
      } catch { return []; }
    },
    /** Instructor routes. Failures throw with the server's message, for the person who asked. */
    async instructor(path, body) {
      let response;
      try {
        response = await fetchImpl(`${root}${path}`, body === undefined ? { headers: headers() } : { method: 'POST', headers: headers(), body: JSON.stringify(body) });
      } catch { throw new Error('The server could not be reached. Your level was not saved.'); }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error?.message || `The server answered with an error (${response.status}).`);
      return data;
    },
    async loadProgress() {
      if (!online || !token) return [];
      try {
        const response = await fetchImpl(`${root}/progress?gameId=${encodeURIComponent(gameId)}`, { headers: headers() });
        if (!response.ok) return [];
        const data = await response.json();
        return Array.isArray(data?.progress) ? data.progress : [];
      } catch { return []; }
    }
  };
}
