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
export function createApiClient({ base = configured.base, anonKey = configured.anonKey, token = configured.token,
  fetchImpl = (...args) => globalThis.fetch(...args), onStatus = () => {}, onProgress = () => {},
  retryDelays = [1000, 3000], wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const online = !!base;
  const root = base.replace(/\/+$/, '');
  const headers = () => ({ 'Content-Type': 'application/json',
    ...(anonKey ? { apikey: anonKey } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) });
  let queue = Promise.resolve(), pending = 0, lastFailed = false;
  onStatus(online ? 'saved' : 'offline');

  async function post(body) {
    // The same submissionId is reused for every transport retry of one move.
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
    /** Records one deliberate guided move. Never throws; never blocks the caller. */
    recordMove({ lessonId, levelVersion, stepIndex, choice, target }) {
      if (!online) return Promise.resolve(null);
      const body = { submissionId: newSubmissionId(), gameId: GAME_ID, levelId: levelIdFor(lessonId), levelVersion,
        answer: { stepIndex, choice, target } };
      pending++; onStatus('saving');
      // Serialize so the server sees moves in the order the student made them.
      const result = queue.then(() => post(body)).then(response => {
        lastFailed = false;
        if (response?.progress) onProgress([response.progress]);
        return response;
      }, () => { lastFailed = true; return null; }).finally(() => {
        pending--;
        if (!pending) onStatus(lastFailed ? 'failed' : 'saved');
      });
      queue = result;
      return result;
    },
    async loadProgress() {
      if (!online) return [];
      try {
        const response = await fetchImpl(`${root}/progress?gameId=${GAME_ID}`, { headers: headers() });
        if (!response.ok) return [];
        const data = await response.json();
        const progress = Array.isArray(data?.progress) ? data.progress : [];
        onProgress(progress);
        return progress;
      } catch { return []; }
    }
  };
}
