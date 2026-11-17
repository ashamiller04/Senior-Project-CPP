// Memory Leak Fix-It: edit a leaking C++ program until it frees everything and still computes
// the same result. Exercises by the game's original author (content/memory-leaks.json); the check
// runs the program in Lobster here (src/leak-check.js) and again on the server when online.
import content from '../content/memory-leaks.json';
import { createGameClient } from './game-api.js';
import { highlightLines } from './cpp-highlight.js';
import { createLeakRunner } from './leak-worker.js';
import { leakMemoryHTML, drawLeakConnections } from './leak-memory.js';
import { addedLineIndexes, builtInExercises, completedFromServer, LEAKS_GAME_ID, leakProgressKey, nextExerciseIndex, parseLeakProgress, publishedExercise } from './leak-logic.js';

const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
// Must match the editor's CSS: the line marker is positioned from these.
const EDITOR_PADDING = 14, EDITOR_LINE = 22;
const syncLabels = { offline: 'Offline', saving: 'Saving…', saved: 'Saved', failed: 'Not saved' };
const syncTitles = { offline: 'Progress is stored in this browser only.', saving: 'Recording your check.', saved: 'Your checks are recorded.', failed: 'A check could not be recorded. You can keep playing.' };
// Code and C++ terms in feedback read as code.
const codeText = text => escape(text)
  .replace(/\bthe ([\w:]+(?:\[\d+\])?\*?) created on line/g, 'the <code>$1</code> created on line')
  .replace(/(^|[\s(])(delete\[\]|delete|new\[\]|new|main|cin)(?=[\s.,)]|$)/g, '$1<code>$2</code>');

/** Shows a createGameClient status (offline, saving, saved, failed) beside the progress bar. */
export function showLeakSync(status) {
  const element = $('leaks-sync');
  element.textContent = syncLabels[status]; element.dataset.state = status; element.title = syncTitles[status];
}

function readStorage(key) { try { return localStorage.getItem(key); } catch { return null; } }
function writeStorage(key, value) { try { localStorage.setItem(key, value); } catch { /* Storage is optional. */ } }

/** `client` is a createGameClient for memory-leaks; `store` lists published instructor levels. */
/** `onProgress` runs when server progress adds completed exercises, so the home page can update. */
export function createLeakGame({ memoryPrefix, client: given, store, onExitPreview = () => {}, onProgress = () => {} }) {
  const client = given ?? createGameClient({ gameId: LEAKS_GAME_ID, onStatus: showLeakSync });
  const builtIn = builtInExercises(content);
  const exercises = [...builtIn];
  const runner = createLeakRunner();
  const edits = new Map();
  let index = 0, done = new Set(), storageKey = leakProgressKey('', memoryPrefix);
  let check = null, checking = false, showFix = false, walkthrough = null, walkthroughIndex = 0, tracing = false;
  let generation = 0, gutterLines = 0, entered = false;
  const exercise = () => exercises[index];
  const counted = () => exercises.filter(item => !item.preview);
  const solvedNow = () => check?.passed && check.source === $('leaks-source').value;

  function save() { writeStorage(storageKey, JSON.stringify([...done])); }
  // `owner` is the storage key when the request started; a reply for an earlier account is ignored.
  function markDone(ids, owner) {
    if (owner !== storageKey) return;
    const before = done.size;
    for (const id of ids) done.add(id);
    if (done.size !== before) { save(); renderRail(); renderProgress(); onProgress(); }
  }
  function loadServerProgress() {
    const owner = storageKey;
    client.loadProgress().then(progress => markDone(completedFromServer(progress, exercises), owner));
  }

  function renderRail() {
    $('leaks-path').innerHTML = exercises.map((item, position) => {
      const active = position === index, complete = done.has(item.id);
      return `<button class="path-item${active ? ' active' : ''}${complete ? ' done' : ''}" data-exercise="${position}" aria-label="Exercise ${position + 1}: ${escape(item.title)}${complete ? ', completed' : ''}"${active ? ' aria-current="step"' : ''}><span class="path-number">${complete ? '✓' : position + 1}</span><span class="path-name">${escape(item.preview ? `Preview: ${item.title}` : item.title)}${complete ? '<small>Completed</small>' : ''}</span></button>`;
    }).join('');
    const path = $('leaks-path'), active = path.querySelector('.active');
    if (active && path.scrollWidth > path.clientWidth) path.scrollLeft = Math.max(0, active.offsetLeft - path.offsetLeft - (path.clientWidth - active.offsetWidth) / 2);
  }
  function renderProgress() {
    const total = counted().length, complete = counted().filter(item => done.has(item.id)).length;
    $('leaks-progress-label').textContent = `${complete} of ${total} complete`;
    $('leaks-saved-progress').textContent = `${complete} of ${total} exercises complete`;
    $('leaks-progress-bar').max = total || 1; $('leaks-progress-bar').value = complete;
  }

  function markLine() {
    const mark = $('leaks-mark'), state = walkthrough?.source === $('leaks-source').value
      ? walkthrough.result.steps[walkthroughIndex - 1] ?? walkthrough.result.initial : null;
    const line = state?.line ?? (check && check.source === $('leaks-source').value ? check.line ?? check.leaks?.[0]?.line ?? null : null);
    mark.hidden = !line || (check?.passed && !state);
    if (mark.hidden) return;
    mark.style.transform = `translateY(${EDITOR_PADDING + (line - 1) * EDITOR_LINE - $('leaks-source').scrollTop}px)`;
    mark.classList.toggle('error', !state);
  }
  function renderEditor() {
    const input = $('leaks-source'), lines = input.value.split('\n').length;
    $('leaks-highlight').innerHTML = `${highlightLines(input.value).join('\n')}\n`;
    if (lines !== gutterLines) {
      gutterLines = lines;
      $('leaks-gutter').innerHTML = Array.from({ length: lines }, (_, line) => `<span>${line + 1}</span>`).join('');
    }
    syncScroll();
  }
  function syncScroll() {
    const input = $('leaks-source');
    $('leaks-highlight').scrollTop = input.scrollTop; $('leaks-highlight').scrollLeft = input.scrollLeft;
    $('leaks-gutter').style.transform = `translateY(${-input.scrollTop}px)`;
    markLine();
  }

  function renderMemory() {
    const leaked = new Set((check?.leaks ?? []).map(leak => leak.id));
    const state = walkthrough?.source === $('leaks-source').value
      ? walkthrough.result.steps[walkthroughIndex - 1] ?? walkthrough.result.initial : check?.state ?? null;
    $('leaks-memory').innerHTML = leakMemoryHTML(state, leaked, check?.heapAddresses);
    $('leaks-memory-status').textContent = tracing ? 'Preparing…' : walkthrough?.source === $('leaks-source').value
      ? walkthrough.result.status !== 'finished' ? 'Stopped' : walkthroughIndex >= walkthrough.result.steps.length ? 'Program finished' : `Step ${walkthroughIndex} of ${walkthrough.result.steps.length}`
      : checking ? 'Running…' : !check?.state ? '' : check.status === 'runtime_error' ? `Stopped${check.line ? ` at line ${check.line}` : ''}` : 'End of main';
    requestAnimationFrame(() => drawLeakConnections($('leaks-canvas'), $('leaks-memory'), $('leaks-connections'), state));
  }

  function renderFix() {
    // Offered after a failed check, never shown on its own; levels graded on the server have no fix to show.
    const current = exercise(), canShow = !!current.solution && !!check && !check.passed && !checking;
    $('leaks-show-fix').hidden = !canShow || showFix;
    $('leaks-fix').hidden = !showFix || !current.solution;
    if ($('leaks-fix').hidden) return;
    const added = addedLineIndexes(current.code, current.solution), highlighted = highlightLines(current.solution);
    $('leaks-fix-lines').innerHTML = current.solution.split('\n').map((_, line) => `<div class="code-line${added.has(line) ? ' added' : ''}"><span class="line-number">${line + 1}</span><code>${highlighted[line] || ' '}</code>${added.has(line) ? '<span class="sr-only">(added)</span>' : ''}</div>`).join('');
  }

  function render() {
    const current = exercise();
    renderRail(); renderProgress();
    $('leaks-title').textContent = current.preview ? `Preview: ${current.title}` : current.title;
    $('leaks-prompt').textContent = current.prompt;
    $('leaks-exit-preview').hidden = !current.preview;
    const solved = solvedNow();
    $('leaks-solved').hidden = !solved;
    if (solved) $('leaks-solved').innerHTML = `<strong>Correct</strong><p>${codeText(check.message)}</p>`;
    const failed = check && !check.passed && check.source === $('leaks-source').value;
    $('leaks-feedback').className = `feedback${failed ? ` ${check.unverified ? 'pending' : 'error'}` : ''}`;
    $('leaks-feedback').innerHTML = failed ? codeText(check.message) : check?.error ? escape(check.error) : '';
    if (check?.error) $('leaks-feedback').className = 'feedback error';
    const next = nextExerciseIndex(exercises, done, index);
    $('leaks-check-label').textContent = checking ? 'Checking…' : solved ? (current.preview ? 'Back to level editor' : next === -1 ? 'Back to all puzzles' : 'Next exercise') : 'Check fix';
    $('leaks-check').disabled = checking;
    $('leaks-check').dataset.action = solved ? 'next' : 'check';
    $('leaks-reset').disabled = checking || $('leaks-source').value === current.code;
    const activeWalkthrough = walkthrough?.source === $('leaks-source').value;
    $('leaks-trace-back').disabled = tracing || !activeWalkthrough || walkthroughIndex === 0;
    $('leaks-trace-step').disabled = tracing || (activeWalkthrough && walkthroughIndex >= walkthrough.result.steps.length);
    $('leaks-trace-run').disabled = tracing || !activeWalkthrough || walkthroughIndex >= walkthrough.result.steps.length;
    $('leaks-trace-reset').disabled = tracing || !activeWalkthrough || walkthroughIndex === 0;
    renderFix(); markLine();
  }

  function load(position, { focus = false } = {}) {
    index = position; generation++; checking = false; check = null; showFix = false; walkthrough = null; walkthroughIndex = 0; tracing = false;
    const current = exercise();
    $('leaks-source').value = edits.get(current.id) ?? current.code;
    $('leaks-source').scrollTop = 0;
    renderEditor(); render(); renderMemory();
    if (focus) $('leaks-title').focus({ preventScroll: true });
  }

  async function runCheck() {
    const current = exercise(), source = $('leaks-source').value, ticket = ++generation, owner = storageKey;
    walkthrough = null; walkthroughIndex = 0;
    checking = true; showFix = false; render(); renderMemory();
    let result;
    try { result = await runner.run('leak-check', source, current.solution, current.code); }
    catch (error) { result = { passed: false, status: 'error', error: error.message, leaks: [], state: null }; }
    if (ticket !== generation) return;
    checking = false; check = { ...result, source };
    if (result.passed && !current.preview) { done.add(current.id); save(); }
    render(); renderMemory();
    (solvedNow() ? $('leaks-check') : $('leaks-feedback')).focus?.({ preventScroll: true });
    // Local feedback is immediate; when online the server runs the program again, and its verdict counts.
    if (current.preview || !current.levelId || result.status === 'error') return;
    const response = await client.submit({ levelId: current.levelId, levelVersion: current.version, answer: { code: source } });
    if (owner !== storageKey) return;
    if (!response?.feedback || ticket !== generation) {
      if (response?.progress?.completed) markDone([current.id], owner);
      return;
    }

    if (response.correct !== result.passed || result.unverified) {
      check = { ...check, passed: response.correct, unverified: false, status: response.feedback.status, message: response.feedback.message };
      if (response.correct) done.add(current.id); else if (!response.progress?.completed) done.delete(current.id);
      save(); render();
    }
    if (response.progress?.completed) markDone([current.id], owner);
  }

  async function prepareWalkthrough() {
    const source = $('leaks-source').value, ticket = ++generation;
    tracing = true; walkthrough = null; walkthroughIndex = 0; render(); renderMemory();
    try {
      const result = await runner.run('leak-trace', source);
      if (ticket !== generation) return;
      walkthrough = { source, result };
    } catch (error) {
      if (ticket !== generation) return;
      walkthrough = { source, result: { status: 'error', message: error.message, initial: null, steps: [] } };
    } finally {
      if (ticket === generation) { tracing = false; render(); renderMemory(); }
    }
  }

  async function traceStep() {
    if (tracing) return;
    if (walkthrough?.source !== $('leaks-source').value) await prepareWalkthrough();
    if (!walkthrough || !['finished', 'runtime_error'].includes(walkthrough.result.status)) return;
    walkthroughIndex = Math.min(walkthroughIndex + 1, walkthrough.result.steps.length);
    render(); renderMemory();
  }

  function primary() {
    if (checking) return;
    if ($('leaks-check').dataset.action === 'check') { runCheck(); return; }
    if (exercise().preview) { onExitPreview(); return; }
    const next = nextExerciseIndex(exercises, done, index);
    if (next === -1) { location.hash = '#/home'; return; }
    load(next, { focus: true });
  }

  async function refreshLevels() {
    let published = [];
    try { published = (await store.playable()).map(publishedExercise); } catch { /* Built-in exercises still work. */ }
    const selected = exercise()?.id, preview = exercises.filter(item => item.preview);
    exercises.splice(builtIn.length, exercises.length, ...published, ...preview);
    const position = exercises.findIndex(item => item.id === selected);
    if (position >= 0) index = position;
    else if (entered) { load(0); return; } else index = 0;
    if (entered) render();
  }

  $('leaks-source').addEventListener('input', () => {
    edits.set(exercise().id, $('leaks-source').value);
    walkthrough = null; walkthroughIndex = 0;
    renderEditor(); render();
  });
  $('leaks-source').addEventListener('scroll', syncScroll);
  $('leaks-source').addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); primary(); return; }
    // Tab indents instead of leaving the editor; Escape then Tab still moves focus on.
    if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      document.execCommand?.('insertText', false, '  ');
    }
  });
  $('leaks-check').addEventListener('click', primary);
  $('leaks-reset').addEventListener('click', () => {
    edits.delete(exercise().id); generation++; checking = false; check = null; showFix = false; walkthrough = null; walkthroughIndex = 0; tracing = false;
    $('leaks-source').value = exercise().code;
    renderEditor(); render(); renderMemory();
    $('leaks-source').focus();
  });
  $('leaks-show-fix').addEventListener('click', () => { showFix = true; render(); $('leaks-fix').focus({ preventScroll: false }); });
  $('leaks-trace-step').addEventListener('click', traceStep);
  $('leaks-trace-back').addEventListener('click', () => { walkthroughIndex = Math.max(0, walkthroughIndex - 1); render(); renderMemory(); });
  $('leaks-trace-run').addEventListener('click', () => { walkthroughIndex = walkthrough?.result.steps.length ?? 0; render(); renderMemory(); });
  $('leaks-trace-reset').addEventListener('click', () => { walkthroughIndex = 0; render(); renderMemory(); });
  $('leaks-path').addEventListener('click', event => {
    const button = event.target.closest('[data-exercise]');
    if (button) load(Number(button.dataset.exercise));
  });
  $('leaks-exit-preview').addEventListener('click', () => onExitPreview());
  $('leaks-help').addEventListener('click', () => $('leaks-help-dialog').showModal());
  for (const button of $('leaks-help-dialog').querySelectorAll('[data-close]')) button.addEventListener('click', () => $('leaks-help-dialog').close());
  new ResizeObserver(() => drawLeakConnections($('leaks-canvas'), $('leaks-memory'), $('leaks-connections'), check?.state ?? null)).observe($('leaks-canvas'));

  return {
    enter() {
      entered = true;
      const preview = exercises.findIndex(item => item.preview);
      const first = preview >= 0 ? preview : nextExerciseIndex(exercises, done, exercises.length - 1);
      load(first === -1 ? 0 : first);
      refreshLevels();
      loadServerProgress();
    },
    // Runs after the shell sets the new token. The next account starts from the starter code.
    sessionChanged(memoryKey) {
      storageKey = leakProgressKey(memoryKey, memoryPrefix);
      done = parseLeakProgress(readStorage(storageKey));
      edits.clear(); generation++; checking = false; check = null; showFix = false; walkthrough = null; walkthroughIndex = 0; tracing = false;
      if (entered) $('leaks-source').value = exercise().code;
      entered = false;
      loadServerProgress();
    },
    progress: () => ({ done: counted().filter(item => done.has(item.id)).length, total: counted().length }),
    setToken: token => client.setToken(token),
    refreshLevels,
    /** An instructor tries an unsaved level; nothing is recorded or counted. */
    preview(level) {
      const position = exercises.findIndex(item => item.preview);
      if (position >= 0) exercises.splice(position, 1);
      edits.delete('preview');
      exercises.push({ ...level, id: 'preview', levelId: null, version: 0, preview: true });
      if (entered) load(exercises.length - 1);
    },
    clearPreview() {
      const position = exercises.findIndex(item => item.preview);
      if (position < 0) return;
      exercises.splice(position, 1);
      if (index >= exercises.length || index === position) index = 0;
      if (entered) load(index);
    }
  };
}
