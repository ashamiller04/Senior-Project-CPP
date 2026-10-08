import catalog from '../content/puzzles.json';
import { describePiece, pieceName } from './pieces.js';
import { validateMove } from './interaction.js';
import workerURL, { workerType } from './worker-url.js';

const lessons = catalog.lessons;
const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
const hex = address => `0x${address.toString(16).toUpperCase()}`;
const emptyMemory = () => ({ frames: [], heap: [], statics: [], unreachable: [], events: [], output: '', steps: 0 });
function readStorage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function saveStorage(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage is optional. */ } }
const stored = readStorage('memory-mapper.completed.v2', []);
const completed = new Set(Array.isArray(stored) ? stored.filter(id => lessons.some(lesson => lesson.id === id)) : []);
let mode = 'guided', lessonIndex = 0, prepared = null, cursor = 0, solved = false, chosen = null, memory = emptyMemory();
let lessonComplete = false, ready = false, busy = false, running = false, runnable = false, dirty = true, editing = true;
let compiledSource = '', sandboxSource = lessons[0].source, feedback = '', feedbackKind = '', generation = 0;
let notes = [], sandboxMessage = '', fatal = false;
let choiceOrder = [];
let showAddresses = false, changedObjects = new Set();
const pathNames = ['Function frames', 'Stack & heap', 'Pointers & aliases', 'Dynamic arrays', 'Memory lifetime'];
const lesson = () => lessons[lessonIndex];
const currentStep = () => lesson().steps[cursor];
const announce = text => { $('announcement').textContent = text; };
function shuffledPieces() {
  const order = currentStep().choices.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

class EngineClient {
  constructor() {
    this.worker = new Worker(workerURL, { type: workerType });
    this.sequence = 0; this.pending = new Map();
    this.worker.onmessage = ({ data }) => {
      const request = this.pending.get(data.id);
      if (!request) return;
      clearTimeout(request.timer); this.pending.delete(data.id);
      if (data.error) { const error = new Error(data.error); error.state = data.state; request.reject(error); }
      else request.resolve(data.result);
    };
    this.worker.onerror = event => { event.preventDefault(); this.destroy(new Error('Engine could not load. Reload the page or restart the local preview.')); };
  }
  request(command, payload = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => this.destroy(new Error('Engine timed out. Reduce the program size, then compile again.')), 6000);
      this.pending.set(id, { resolve, reject, timer });
      this.worker.postMessage({ id, command, ...payload });
    });
  }
  destroy(error = new Error('Canceled')) {
    this.worker.terminate();
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error); }
    this.pending.clear();
  }
}
let engine = null;
function replaceEngine() { engine?.destroy(); engine = new EngineClient(); }

function renderSelect() {
  if (mode === 'guided') {
    $('select-label').textContent = 'Learning objective';
    $('lesson-select').innerHTML = lessons.map((item, index) => `<option value="${index}">${String(index + 1).padStart(2, '0')} / 05 · ${escape(item.title)}${completed.has(item.id) ? ' ✓' : ''}</option>`).join('');
    $('lesson-select').value = lessonIndex;
  } else {
    $('select-label').textContent = 'Example';
    $('lesson-select').innerHTML = `<option value="current">Current code</option>${lessons.map((item, index) => `<option value="${index}">${escape(item.title)}</option>`).join('')}<option value="leak">Lost heap address</option><option value="null">Null pointer access</option><option value="input">Runtime array size from input</option>`;
    $('lesson-select').value = 'current';
  }
  $('saved-progress').textContent = `${completed.size} of 5 objectives complete`;
  $('lesson-path').innerHTML = lessons.map((item, index) => `<button class="path-item${mode === 'guided' && index === lessonIndex ? ' active' : ''}${completed.has(item.id) ? ' done' : ''}" data-lesson="${index}" aria-label="Objective ${index + 1}: ${escape(pathNames[index])}"${mode === 'guided' && index === lessonIndex ? ' aria-current="step"' : ''}><span class="path-number">${index + 1}</span><span class="path-name">${pathNames[index]}<small>${item.steps.length} steps${completed.has(item.id) ? ' · completed' : ''}</small></span></button>`).join('');
}

function codeHTML(source, activeLine) {
  return source.split('\n').map((line, index) => `<div class="code-line${index + 1 === activeLine ? ' active' : ''}" data-line="${index + 1}"${index + 1 === activeLine ? ' aria-current="step"' : ''}><span class="line-number">${index + 1}</span><code>${escape(line || ' ')}</code>${index + 1 === activeLine ? '<span class="line-marker" aria-hidden="true">▶</span>' : ''}</div>`).join('');
}
function pieceVisual(piece) {
  if (piece.visual === 'value') return `<span class="piece-payload" aria-hidden="true"><span class="piece-number">${escape(piece.payload)}</span></span>`;
  if (piece.visual === 'pointer' || piece.visual === 'alias') return `<span class="piece-payload piece-detail" aria-hidden="true"><span>${piece.visual === 'alias' ? 'Names' : 'Target'}</span><code>${escape(piece.payload)}</code></span>`;
  if (piece.visual === 'array') return `<span class="piece-payload piece-detail" aria-hidden="true"><strong>${escape(piece.payload)}</strong><span>elements</span></span>`;
  return '';
}
function destination(target, text) {
  if (!ready || solved || lessonComplete) return '';
  const title = target === 'stack' ? 'New function' : target === 'heap' ? 'New heap object' : 'New variable';
  const caption = target === 'stack' ? 'Drop a function call here' : target === 'heap' ? 'Drop newly allocated memory here' : `Drop into ${target.slice(6)}()`;
  return `<button class="destination drop-zone${target.startsWith('frame:') ? ' variable-zone' : ''}" data-target="${escape(target)}" aria-label="${escape(text)}"><strong>${title}</strong><span>${escape(caption)}</span></button>`;
}
function objectHTML(object, target, aliases = []) {
  const interactive = mode === 'guided' && ready && !solved;
  const tag = interactive ? 'button' : 'div';
  let value = object.display || `${object.children.length} members`;
  if (object.kind === 'array') value = `${object.count} elements`;
  if (object.initialized === false && !object.children.length) value = '?';
  if (object.kind === 'pointer' && object.initialized) value = object.value === 0 ? 'nullptr' : !object.valid ? '⚠ invalid' : object.onePast ? '→ past end' : `→ ${object.targetName === 'allocated object' ? 'heap value' : object.targetName || 'address'}`;
  const classes = `value-cell${interactive ? ' destination' : ''}${object.kind === 'pointer' ? ' pointer-value' : ''}${object.kind === 'array' ? ' array-parent' : ''}${object.initialized === false && !object.children.length ? ' unknown' : ''}${object.initialized && !object.valid ? ' invalid' : ''}${changedObjects.has(object.id) ? ' changed' : ''}`;
  const binding = aliases.filter(alias => alias.target === object.id).map(alias => `<span class="alias">${escape(alias.name)} ≡ ${escape(object.name)}</span>`).join('');
  const pointer = object.kind === 'pointer' && object.initialized && object.value !== 0 && (!object.valid || object.onePast)
    ? `<div class="pointer-description">${!object.valid ? 'Dangling or invalid target' : 'One past end; cannot dereference'}</div>` : '';
  const children = object.children.length ? `<div class="${object.kind === 'array' ? 'array-grid' : 'nested'}">${object.children.map((child, index) => objectHTML(child, `${target}:${index}`, aliases)).join('')}</div>` : '';
  return `<div class="object"${interactive ? ` data-drop-target="${escape(target)}" data-variable="${escape(object.name)}"` : ''}><div class="object-header"><span class="object-name">${escape(object.name === 'allocated object' ? object.kind === 'array' ? 'array' : 'value' : object.name)}</span><span class="object-type">${escape(object.type)}</span>${binding}</div><${tag} class="${classes}" data-object="${object.id}"${interactive ? ` data-target="${escape(target)}" aria-label="${escape(object.name)}: ${escape(value === '?' ? 'uninitialized' : value)}, at ${hex(object.address)}"` : ''}>${escape(value)}</${tag}><span class="address-label">${hex(object.address)} · ${object.size} B</span>${pointer}${children}${object.truncated ? '<p class="small muted">Display truncated; execution still uses the full object.</p>' : ''}</div>`;
}
function renderMemory() {
  const state = memory || emptyMemory();
  const guided = mode === 'guided';
  const canPlace = guided && ready && !solved && !lessonComplete;
  const visibleFrames = state.frames.filter(frame => !frame.library);
  const visibleStatics = state.statics.filter(object => !object.library);
  const frames = [...visibleFrames].reverse().map((frame, index) => `<div class="frame${index ? ' caller' : ''}"${canPlace ? ` data-drop-target="frame:${escape(frame.name)}"` : ''}><div class="frame-heading"><span>${escape(frame.name)}()</span><small>${index === 0 ? 'Active' : 'Caller'}</small></div><div class="frame-body">${frame.objects.map(object => objectHTML(object, `object:${frame.name}:${object.name}`, frame.aliases)).join('') || '<p class="empty-frame">No variables yet.</p>'}</div>${guided ? destination(`frame:${frame.name}`, `${frame.name}() frame`) : ''}</div>`).join('');
  const heap = state.heap.map((object, index) => `<div class="heap-allocation"${canPlace ? ` data-drop-target="heap:${index}"` : ''}><div class="allocation-heading"><span>Heap ${object.kind === 'array' ? 'array' : 'value'} ${index + 1}</span><small>${escape(object.type)}</small></div>${objectHTML(object, `heap:${index}`)}${object.kind === 'array' ? `<p class="array-note">${object.count} adjacent elements · one allocation</p>` : ''}</div>`).join('');
  const stackIcon = '<svg class="region-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4"/></svg>';
  const heapIcon = '<svg class="region-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="8" width="7" height="7" rx="1"/><rect x="4" y="15" width="7" height="7" rx="1"/></svg>';
  $('memory').classList.toggle('placing', canPlace && chosen !== null);
  $('memory').innerHTML = `<section class="stack-region"${canPlace ? ' data-region-target="stack"' : ''}><div class="region-header"><h3 class="region-title">${stackIcon}<span>Stack</span></h3></div>${guided ? destination('stack', 'Add a function to the stack') : ''}${frames || '<div class="empty-region"><strong>No functions on the stack</strong></div>'}</section><section class="heap-region"${canPlace ? ' data-region-target="heap"' : ''}><div class="region-header"><h3 class="region-title">${heapIcon}<span>Heap</span></h3></div>${heap || (canPlace ? '' : '<div class="empty-region"><strong>No heap memory in use</strong></div>')}${guided ? destination('heap', 'Add memory to the heap') : ''}</section>${visibleStatics.length ? `<details class="static-region"><summary>Global variables (${visibleStatics.length})</summary><p>These variables exist for the whole program.</p>${visibleStatics.map(object => objectHTML(object, `static:${object.name}`)).join('')}</details>` : ''}${state.atEnd && state.heap.length ? `<div class="leak-warning">Memory leak: ${state.heap.length} allocation${state.heap.length === 1 ? '' : 's'} remain after the program returned. Ending a frame does not free dynamic storage.</div>` : ''}`;
  $('unknown-key').hidden = !JSON.stringify([visibleFrames, state.heap, visibleStatics]).includes('"initialized":false');
  if (canPlace) {
    const targets = $('memory').querySelectorAll('.drop-zone, .frame[data-drop-target], .heap-allocation[data-drop-target], .value-cell[data-target]');
    targets.forEach((target, index) => {
      // Draw one border on the actual box/tile, never around its name/type.
      // A traveling mask brightens those same dashes without moving them.
      const maskId = `drop-wave-${index}`;
      target.classList.add('drop-cue');
      target.insertAdjacentHTML('beforeend', `<svg class="target-outline" aria-hidden="true" focusable="false"><defs><mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%"><rect class="target-sweep" pathLength="100"/></mask></defs><rect class="target-base"/><rect class="target-wave" mask="url(#${maskId})"/></svg>`);
    });
  }
  requestAnimationFrame(drawConnections);
}
function drawConnections() {
  const svg = $('connections'); svg.innerHTML = '<defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7" fill="#aacbff"/></marker></defs>';
  const bounds = $('memory-canvas').getBoundingClientRect();
  const flatten = objects => objects.flatMap(object => [object, ...flatten(object.children)]);
  const objects = [...(memory?.frames || []).flatMap(frame => flatten(frame.objects)), ...flatten(memory?.heap || []), ...flatten(memory?.statics || [])];
  for (const object of objects.filter(object => object.kind === 'pointer' && object.target && object.valid)) {
    const from = document.querySelector(`[data-object="${object.id}"]`), to = document.querySelector(`[data-object="${object.target}"]`);
    if (!from || !to) continue;
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    if (!a.width || !b.width) continue;
    const sx = a.right - bounds.left, sy = a.top + a.height / 2 - bounds.top;
    let tx = b.left - bounds.left, ty = b.top + b.height / 2 - bounds.top;
    const sameColumn = Math.abs(a.left - b.left) < 90;
    let path;
    if (sameColumn) { tx = b.right - bounds.left; const lane = Math.max(sx, tx) + 23; path = `M${sx},${sy} C${lane},${sy} ${lane},${ty} ${tx},${ty}`; }
    else { const middle = (sx + tx) / 2; path = `M${sx},${sy} C${middle},${sy} ${middle},${ty} ${tx},${ty}`; }
    svg.insertAdjacentHTML('beforeend', `<path d="${path}" fill="none" stroke="#111b2b" stroke-width="5"/><path d="${path}" fill="none" stroke="#aacbff" stroke-width="1.7" marker-end="url(#arrow)"/><circle cx="${sx}" cy="${sy}" r="3" fill="#aacbff"/>`);
  }
}

function render() {
  const guided = mode === 'guided';
  document.body.classList.toggle('sandbox', !guided);
  document.body.classList.toggle('show-addresses', showAddresses);
  $('toggle-addresses').textContent = showAddresses ? 'Hide addresses' : 'Show addresses';
  $('toggle-addresses').setAttribute('aria-pressed', showAddresses);
  $('example-nav').hidden = guided;
  $('progress').hidden = !guided;
  $('guided-tab').classList.toggle('active', guided); $('guided-tab').setAttribute('aria-pressed', guided);
  $('sandbox-tab').classList.toggle('active', !guided); $('sandbox-tab').setAttribute('aria-pressed', !guided);
  $('title').textContent = guided ? pathNames[lessonIndex] : 'Sandbox';
  $('sandbox-controls').hidden = guided; $('sandbox-summary').hidden = guided; $('move').hidden = !guided || lessonComplete;
  $('completion').hidden = !guided || !lessonComplete;
  $('code-lines').hidden = !guided && editing; $('editor').hidden = guided || !editing;
  $('edit-code').hidden = guided || editing;
  $('code-lines').innerHTML = codeHTML(guided ? lesson().source : compiledSource || sandboxSource, guided && ready && !lessonComplete ? currentStep().line : !dirty ? memory?.line : null);
  const line = guided && !lessonComplete ? currentStep()?.line : memory?.line;
  $('line-caption').textContent = line ? `Line ${line}` : guided && lessonComplete ? 'Complete' : '';
  $('editor-note').hidden = guided || !dirty;
  $('editor-note').textContent = 'Compile to update memory.';
  if (guided) {
    const count = lessonComplete ? lesson().steps.length : cursor + (solved ? 1 : 0);
    $('progress-label').textContent = `Step ${Math.min(cursor + 1, lesson().steps.length)} of ${lesson().steps.length}${lessonComplete ? ' · complete' : ''}`;
    $('progress-bar').max = lesson().steps.length; $('progress-bar').value = count;
    $('engine-status').textContent = !ready ? 'Loading' : lessonComplete ? 'Complete' : solved ? 'Updated' : 'Ready';
    $('instruction').textContent = ready ? currentStep().prompt : 'Preparing your lesson…';
    $('choices').innerHTML = ready ? choiceOrder.map(index => {
      const label = currentStep().choices[index];
      const piece = describePiece(label);
      const content = `<span class="piece-title">${escape(piece.title)}</span><span class="piece-subject">${piece.subjectType ? `<span>${escape(piece.subjectType)}</span>` : ''}<code>${escape(piece.subject)}</code></span>${pieceVisual(piece)}`;
      return `<button class="choice${chosen === index ? ' selected' : ''}" data-choice="${index}" draggable="${!solved}" aria-label="${escape(pieceName(piece))}" aria-pressed="${chosen === index}"${solved ? ' disabled' : ''}><span class="drag-grip" aria-hidden="true">⠿</span>${content}</button>`;
    }).join('') : '';
    $('feedback').textContent = feedback; $('feedback').className = `feedback ${feedbackKind}`;
    $('hint').disabled = !ready || solved;
    $('choices').hidden = solved || lessonComplete;
    document.querySelector('.tray-header').hidden = solved || lessonComplete;
    $('interaction-help').hidden = solved || lessonComplete;
    $('next').disabled = !ready || !solved;
    $('next').textContent = cursor === lesson().steps.length - 1 ? 'Finish exercise' : 'Continue';
    $('hint-text').textContent = currentStep()?.hint || '';
    $('interaction-help').textContent = chosen === null ? 'Drag onto the box or value it changes' : 'Choose the box or value it changes';
    $('transfer').textContent = lesson().transfer; $('answer').textContent = lesson().answer;
    $('next-lesson').textContent = lessonIndex === lessons.length - 1 ? 'Review exercises' : 'Next exercise';
  } else {
    $('engine-status').textContent = busy ? running ? 'Running' : 'Working' : dirty ? 'Source changed' : fatal ? 'Stopped' : memory?.atEnd ? 'Finished' : memory?.blocked ? 'Needs input' : runnable ? 'Paused' : 'Ready to compile';
    $('compile').disabled = busy;
    $('step').disabled = busy || dirty || !runnable || fatal || memory?.atEnd || memory?.blocked;
    $('run').disabled = !running && (busy || dirty || !runnable || fatal || memory?.atEnd || memory?.blocked);
    $('run').textContent = running ? 'Stop' : 'Run';
    $('reset-run').disabled = busy || !compiledSource;
    $('run-status').textContent = sandboxMessage;
    $('output').textContent = memory?.output || 'No output yet.';
    $('input-form').hidden = !memory?.blocked || dirty || busy || fatal;
    const diagnostics = [...notes, ...(memory?.events || [])];
    if (fatal && sandboxMessage) diagnostics.push({ kind: 'execution stopped', message: sandboxMessage });
    $('diagnostics').hidden = !diagnostics.length;
    $('diagnostic-list').innerHTML = diagnostics.map(note => `<li>${note.line ? `Line ${note.line}: ` : ''}${escape(note.kind)} — ${escape(note.message)}</li>`).join('');
  }
  renderMemory();
}

async function loadLesson(index = lessonIndex) {
  const token = ++generation;
  lessonIndex = index; mode = 'guided'; ready = false; prepared = null; cursor = 0; solved = false; chosen = null; lessonComplete = false;
  running = false; busy = false; feedback = ''; feedbackKind = ''; memory = emptyMemory(); changedObjects.clear(); $('hint-text').hidden = true;
  choiceOrder = shuffledPieces();
  replaceEngine(); renderSelect(); render();
  try {
    const result = await engine.request('lesson', { lesson: lesson() });
    if (token !== generation) return;
    prepared = result; memory = result.initial; ready = true; render();
  } catch (error) {
    if (token !== generation || error.message === 'Canceled') return;
    feedback = error.message; feedbackKind = 'error'; render();
  }
}
function selectChoice(index) {
  if (!ready || mode !== 'guided' || solved) return;
  chosen = chosen === index ? null : index;
  // Preserve the focused card while updating selection styling.
  document.querySelectorAll('[data-choice]').forEach(button => { button.classList.toggle('selected', Number(button.dataset.choice) === chosen); button.setAttribute('aria-pressed', Number(button.dataset.choice) === chosen); });
  $('interaction-help').textContent = chosen === null ? 'Drag onto the box or value it changes' : 'Choose the box or value it changes';
  $('memory').classList.toggle('placing', chosen !== null);
  announce(chosen === null ? 'Selection canceled.' : `Selected ${pieceName(describePiece(currentStep().choices[chosen]))}. Choose its destination.`);
}
function place(target) {
  const result = validateMove({ mode, ready, solved, choice: chosen, target, step: currentStep() });
  if (!result.accepted) {
    if (result.reason === 'locked') return;
    feedback = result.reason === 'selection' ? 'Select or drag a piece first.' : result.reason === 'action' ? currentStep().errors?.[chosen] || 'That piece does not match the highlighted line. Compare its effect with the code.' : 'This piece does not change that destination. Compare the code with the memory diagram.';
    $('hint-text').hidden = true;
    feedbackKind = 'error'; $('feedback').textContent = feedback; $('feedback').className = 'feedback error'; return;
  }
  solved = true; chosen = null; updateMemory(prepared.checkpoints[cursor]); feedback = currentStep().explanation; feedbackKind = 'success';
  $('hint-text').hidden = true; render(); $('next').focus({ preventScroll: true });
}
function updateMemory(next) {
  const objects = state => {
    const flatten = values => values.flatMap(value => [value, ...flatten(value.children)]);
    return flatten([...state.frames.flatMap(frame => frame.objects), ...state.heap, ...state.statics]);
  };
  const previous = new Map(objects(memory).map(object => [object.id, JSON.stringify([object.display, object.value, object.valid, object.initialized])]));
  changedObjects = new Set(objects(next).filter(object => previous.get(object.id) !== JSON.stringify([object.display, object.value, object.valid, object.initialized])).map(object => object.id));
  for (const frame of next.frames) for (const alias of frame.aliases) {
    if (!memory.frames.some(old => old.aliases.some(item => item.name === alias.name && item.target === alias.target))) changedObjects.add(alias.target);
  }
  memory = next;
}
function continueLesson() {
  if (mode !== 'guided' || !ready || !solved) return;
  if (cursor === lesson().steps.length - 1) {
    lessonComplete = true; completed.add(lesson().id); saveStorage('memory-mapper.completed.v2', [...completed]);
    renderSelect(); render(); $('next-lesson').focus({ preventScroll: true }); return;
  }
  cursor++; solved = false; chosen = null; feedback = ''; feedbackKind = ''; choiceOrder = shuffledPieces();
  changedObjects.clear();
  $('hint-text').hidden = true; render(); document.querySelector('[data-choice]')?.focus({ preventScroll: true });
}

function enterSandbox(useLesson = false) {
  ++generation; running = false; busy = false;
  if (mode === 'guided' && (useLesson || sandboxSource === lessons[0].source)) sandboxSource = lesson().source;
  mode = 'sandbox'; memory = emptyMemory(); runnable = false; fatal = false; dirty = true; editing = true; notes = [];
  changedObjects.clear();
  sandboxMessage = 'Edit this example, then compile it to explore its memory.'; compiledSource = '';
  $('editor').value = sandboxSource;
  replaceEngine(); renderSelect(); render();
}
async function compileSandbox(source = $('editor').value) {
  const token = ++generation;
  running = false; busy = true; runnable = false; fatal = false; notes = []; memory = emptyMemory();
  changedObjects.clear();
  sandboxSource = source; $('editor').value = source; sandboxMessage = 'Compiling your C++ program…';
  replaceEngine(); render();
  try {
    const result = await engine.request('compile', { source });
    if (token !== generation) return;
    notes = result.notes; runnable = result.runnable; memory = result.state || emptyMemory();
    compiledSource = result.runnable ? source : ''; dirty = !result.runnable; editing = !result.runnable;
    sandboxMessage = result.runnable ? 'Compiled. Step through execution or run to the end.' : 'Compilation failed. Fix the listed diagnostics, then compile again.';
    if (!result.runnable) $('diagnostics').open = true;
  } catch (error) {
    if (token !== generation || error.message === 'Canceled') return;
    fatal = true; sandboxMessage = error.message; dirty = true; editing = true;
  } finally { if (token === generation) { busy = false; render(); } }
}
async function execute(command, payload = {}) {
  const token = generation;
  busy = true; render();
  try {
    const result = await engine.request(command, payload);
    if (token !== generation) return false;
    updateMemory(result.state);
    if (memory.events.some(event => ['undefined_behavior', 'crash', 'assertion_failure'].includes(event.kind))) {
      fatal = true; running = false; sandboxMessage = 'Execution stopped: Lobster reported invalid behavior. Edit the code, then compile again.'; $('diagnostics').open = true;
    } else sandboxMessage = memory.atEnd ? memory.heap.length ? 'Program finished with live heap allocations. Review the leak below.' : 'Program finished. All dynamic allocations have been freed.' : memory.blocked ? 'The program is waiting for input. Enter a value below.' : `Paused after ${memory.steps} engine operations${memory.line ? ` · next line ${memory.line}` : ''}.`;
    return !memory.atEnd && !memory.blocked && !fatal;
  } catch (error) {
    if (token !== generation || error.message === 'Canceled') return false;
    if (error.state) memory = error.state;
    fatal = true; running = false; sandboxMessage = error.message; $('diagnostics').open = true; return false;
  } finally { if (token === generation) { busy = false; render(); } }
}
async function runProgram() {
  if (running) { running = false; sandboxMessage = 'Stopping at the next execution boundary…'; render(); return; }
  if (busy || dirty || !runnable || fatal) return;
  running = true; const token = generation;
  while (running && token === generation) {
    const keepGoing = await execute('run');
    if (!keepGoing || token !== generation) break;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (token === generation) { running = false; render(); }
}

$('choices').addEventListener('click', event => { const button = event.target.closest('[data-choice]'); if (button) selectChoice(Number(button.dataset.choice)); });
$('choices').addEventListener('dragstart', event => {
  const button = event.target.closest('[data-choice]');
  if (!button || solved || !ready) { event.preventDefault(); return; }
  chosen = null; selectChoice(Number(button.dataset.choice));
  event.dataTransfer.setData('text/plain', `${lesson().id}:${cursor}:${chosen}`); event.dataTransfer.effectAllowed = 'move';
});
function placementTarget(element) {
  const region = element.closest('[data-region-target]');
  const frame = element.closest('.frame[data-drop-target]');
  const label = chosen === null ? '' : currentStep().choices[chosen];
  const piece = describePiece(label);
  // Route by the selected piece's meaning and visible objects, never the answer.
  if (piece.visual === 'add-frame' && region?.dataset.regionTarget === 'stack') return region;
  if (piece.title.startsWith('Create') && region?.dataset.regionTarget === 'heap') return region;
  if (/^(Remove|Keep) .* (from|on) stack$/.test(label) && frame) return frame;
  if (/^delete(?:\[\])? /.test(label)) {
    const allocation = element.closest('.heap-allocation[data-drop-target]');
    if (allocation) return allocation;
  }
  if (frame && ['value', 'pointer'].includes(piece.visual) && /^\w+$/.test(piece.subject)) {
    const exists = [...frame.querySelectorAll('[data-variable]')].some(object => object.dataset.variable === piece.subject);
    if (!exists) return frame;
  }
  return element.closest('[data-target], [data-drop-target], [data-region-target]');
}
const targetName = element => element.dataset.target || element.dataset.dropTarget || element.dataset.regionTarget;
function clearDropHover() { document.querySelectorAll('.drop-hover').forEach(element => element.classList.remove('drop-hover')); }
$('memory').addEventListener('click', event => { const target = placementTarget(event.target); if (target) place(targetName(target)); });
$('memory').addEventListener('dragover', event => { const target = placementTarget(event.target); if (!target || chosen === null || solved) return; event.preventDefault(); clearDropHover(); target.classList.add('drop-hover'); event.dataTransfer.dropEffect = 'move'; });
$('memory').addEventListener('dragleave', event => placementTarget(event.target)?.classList.remove('drop-hover'));
$('memory').addEventListener('drop', event => { event.preventDefault(); const target = placementTarget(event.target); if (!target) return; target.classList.remove('drop-hover'); if (event.dataTransfer.getData('text/plain') === `${lesson().id}:${cursor}:${chosen}`) place(targetName(target)); });
document.addEventListener('dragend', clearDropHover);
document.addEventListener('keydown', event => { if (event.key === 'Escape' && mode === 'guided' && chosen !== null && !document.querySelector('dialog[open]')) selectChoice(chosen); });
$('next').addEventListener('click', continueLesson);
$('lesson-path').addEventListener('click', event => { const button = event.target.closest('[data-lesson]'); if (button) { if (mode === 'sandbox') sandboxSource = $('editor').value; loadLesson(Number(button.dataset.lesson)); } });
$('toggle-addresses').addEventListener('click', () => { showAddresses = !showAddresses; render(); });
$('restart').addEventListener('click', () => loadLesson());
$('next-lesson').addEventListener('click', () => loadLesson((lessonIndex + 1) % lessons.length));
$('guided-tab').addEventListener('click', () => { if (mode === 'sandbox') { sandboxSource = $('editor').value; loadLesson(); } });
$('sandbox-tab').addEventListener('click', () => { if (mode === 'guided') enterSandbox(); });
$('try-sandbox').addEventListener('click', () => enterSandbox(true));
$('hint').addEventListener('click', () => { $('hint-text').hidden = !$('hint-text').hidden; });
$('help').addEventListener('click', () => $('help-dialog').showModal());
$('about').addEventListener('click', () => $('about-dialog').showModal());
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
$('compile').addEventListener('click', () => compileSandbox());
$('step').addEventListener('click', () => { if (!busy && !dirty && runnable && !fatal) execute('step'); });
$('run').addEventListener('click', runProgram);
$('reset-run').addEventListener('click', () => compileSandbox(compiledSource));
$('edit-code').addEventListener('click', () => { editing = true; render(); $('editor').focus(); });
$('editor').addEventListener('input', () => {
  sandboxSource = $('editor').value; dirty = true; running = false;
  ++generation; engine?.destroy(); busy = false; sandboxMessage = 'Source changed — compile to update this memory map.'; render();
});
$('input-form').addEventListener('submit', event => { event.preventDefault(); if (!busy && memory?.blocked && !dirty) { execute('input', { text: $('stdin').value }); $('stdin').value = ''; } });
$('lesson-select').addEventListener('change', event => {
  if (mode === 'guided') { loadLesson(Number(event.target.value)); return; }
  const presets = {
    leak: 'int main() {\n  int* p = new int(7);\n  p = nullptr;\n  return 0;\n}',
    null: 'int main() {\n  int* p = nullptr;\n  *p = 9;\n  return 0;\n}',
    input: '#include <iostream>\nusing namespace std;\n\nint main() {\n  int count = 0;\n  cin >> count;\n  int* data = new int[count];\n  delete[] data;\n  return 0;\n}'
  };
  const source = presets[event.target.value] || lessons[Number(event.target.value)]?.source;
  if (!source) return;
  $('editor').value = source; $('editor').dispatchEvent(new Event('input')); editing = true; render();
});
new ResizeObserver(() => requestAnimationFrame(drawConnections)).observe($('memory-canvas'));
loadLesson();
