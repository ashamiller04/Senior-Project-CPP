import catalog from '../content/puzzles.json';
import { describePiece, pieceName } from './pieces.js';
import { validateMove } from './interaction.js';
import workerURL, { workerType } from './worker-url.js';
import { formatAddress, visibleObjects, storageRange, pointerDetails } from './memory-view.js';
import { routeConnection, connectionPath } from './connection-layout.js';

const lessons = catalog.lessons;
const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
const hex = formatAddress;
const emptyMemory = () => ({ frames: [], heap: [], statics: [], unreachable: [], events: [], output: '', steps: 0 });
function readStorage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function saveStorage(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage is optional. */ } }
const stored = readStorage('memory-mapper.completed.v2', []);
const completed = new Set(Array.isArray(stored) ? stored.filter(id => lessons.some(lesson => lesson.id === id)) : []);
let mode = 'guided', lessonIndex = 0, prepared = null, cursor = 0, solved = false, chosen = null, memory = emptyMemory();
let selectedDestination = null;
let lessonComplete = false, ready = false, busy = false, running = false, runnable = false, dirty = true, editing = true;
let compiledSource = '', sandboxSource = lessons[0].source, feedback = '', feedbackKind = '', generation = 0;
let notes = [], sandboxMessage = '', fatal = false;
let choiceOrder = [];
let showAddresses = true, inspectedId = null, changedObjects = new Set();
const copyExample = 'int main() {\n  int* first = new int(5);\n  int* copy = first;\n  *copy = 9;\n  delete first;\n  return 0;\n}';
const pathNames = ['Function frames', 'Stack & heap', 'Pointers & aliases', 'Dynamic arrays', 'Memory lifetime'];
let reviewIndex = null, trayHeight = 0;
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
    $('lesson-select').innerHTML = `<option value="current">Current code</option><option value="copy">Pointer copy &amp; shared target</option>${lessons.map((item, index) => `<option value="${index}">${escape(item.title)}</option>`).join('')}<option value="leak">Lost heap address</option><option value="null">Null pointer access</option><option value="input">Runtime array size from input</option>`;
    $('lesson-select').value = 'current';
  }
  $('saved-progress').textContent = `${completed.size} of 5 objectives complete`;
  $('lesson-path').innerHTML = lessons.map((item, index) => `<button class="path-item${mode === 'guided' && index === lessonIndex ? ' active' : ''}${completed.has(item.id) ? ' done' : ''}" data-lesson="${index}" aria-label="Objective ${index + 1}: ${escape(pathNames[index])}"${mode === 'guided' && index === lessonIndex ? ' aria-current="step"' : ''}><span class="path-number">${completed.has(item.id) ? '✓' : index + 1}</span><span class="path-name">${pathNames[index]}<small>${item.steps.length} steps${completed.has(item.id) ? ' · completed' : ''}</small></span></button>`).join('');
}

function codeHTML(source, activeLine) {
  return source.split('\n').map((line, index) => `<div class="code-line${index + 1 === activeLine ? ' active' : ''}" data-line="${index + 1}"${index + 1 === activeLine ? ' aria-current="step"' : ''}><span class="line-number">${index + 1}</span><code>${escape(line || ' ')}</code>${index + 1 === activeLine ? '<span class="line-marker" aria-hidden="true">▶</span>' : ''}</div>`).join('');
}
function pieceVisual(piece) {
  if (piece.visual === 'value') return `<span class="piece-payload" aria-hidden="true"><span class="piece-number">${escape(piece.payload)}</span></span>`;
  if (piece.visual === 'pointer' || piece.visual === 'alias') return `<span class="piece-payload piece-detail piece-${piece.visual}" aria-hidden="true"><span>${piece.visual === 'alias' ? 'Names' : 'Target'}</span><code>${escape(piece.payload)}</code></span>`;
  if (piece.visual === 'array') return `<span class="piece-payload piece-detail piece-array" aria-hidden="true"><strong>${escape(piece.payload)}</strong><span>elements</span></span>`;
  return '';
}
function destination(target, text) {
  if (!ready || lessonComplete) return '';
  const title = target === 'stack' ? 'New function' : target === 'heap' ? 'New heap object' : 'New variable';
  const caption = target === 'stack' ? 'Drop a function call here' : target === 'heap' ? 'Drop newly allocated memory here' : `Drop into ${target.slice(6)}()`;
  if (solved) return `<div class="drop-zone inactive${target.startsWith('frame:') ? ' variable-zone' : ''}" aria-hidden="true"><strong>${title}</strong><span>${escape(caption)}</span></div>`;
  return `<button class="destination drop-zone${target.startsWith('frame:') ? ' variable-zone' : ''}" data-target="${escape(target)}" aria-label="${escape(text)}"><strong>${title}</strong><span>${escape(caption)}</span></button>`;
}
function objectHTML(object, target, aliases = []) {
  const interactive = mode === 'guided' && ready && !solved;
  let value = object.display || `${object.children.length} members`;
  if (object.kind === 'array') value = `${object.count} elements`;
  if (object.initialized === false && !object.children.length) value = '?';
  if (object.kind === 'pointer' && object.initialized) value = object.value === 0 ? 'nullptr' : hex(object.value);
  const targetLabel = object.targetName === 'allocated object' ? 'heap value' : object.targetName || 'target';
  const valueHTML = object.kind === 'pointer' && object.initialized
    ? `<span class="pointer-store-label">Stores address</span><code class="pointer-number">${escape(value)}</code><span class="pointer-target-label">${object.value === 0 ? 'No target' : !object.valid ? 'Dangling / invalid' : object.onePast ? 'One past end' : `Points to ${escape(targetLabel)}`}</span>`
    : escape(value);
  const classes = `value-cell${interactive ? ' destination' : ''}${object.kind === 'pointer' ? ' pointer-value' : ''}${object.kind === 'array' ? ' array-parent' : ''}${object.initialized === false && !object.children.length ? ' unknown' : ''}${object.initialized && !object.valid ? ' invalid' : ''}${changedObjects.has(object.id) ? ' changed' : ''}`;
  const binding = aliases.filter(alias => alias.target === object.id).map(alias => `<span class="alias">${escape(alias.name)} ≡ ${escape(object.name)}</span>`).join('');
  const pointer = object.kind === 'pointer' && object.initialized && object.value !== 0 && (!object.valid || object.onePast)
    ? `<div class="pointer-description">${!object.valid ? 'Dangling or invalid target' : 'One past end; cannot dereference'}</div>` : '';
  const children = object.children.length ? object.kind === 'array' ? arrayHTML(object, target, aliases)
    : `<div class="nested">${object.children.map((child, index) => objectHTML(child, `${target}:${index}`, aliases)).join('')}</div>` : '';
  if (object.kind === 'array' && object.children.length) {
    return `<div class="object array-object" data-inspect-object="${object.id}"${interactive ? ` data-drop-target="${escape(target)}"` : ''}><button class="${classes}" data-object="${object.id}" data-inspect="${object.id}"${interactive ? ` data-target="${escape(target)}"` : ''} aria-label="Inspect ${escape(object.type)} array, ${object.size} bytes">${escape(object.type)}</button>${children}${object.truncated ? '<p class="small muted">Display truncated; execution still uses the full object.</p>' : ''}</div>`;
  }
  return `<div class="object" data-inspect-object="${object.id}"${interactive ? ` data-drop-target="${escape(target)}" data-variable="${escape(object.name)}"` : ''}><div class="object-header"><span class="object-name">${escape(object.name === 'allocated object' ? object.kind === 'array' ? 'array' : 'value' : object.name)}</span><span class="object-type">${escape(object.type)}</span>${binding}</div><button class="${classes}" data-object="${object.id}" data-inspect="${object.id}"${interactive ? ` data-target="${escape(target)}"` : ''} aria-label="${escape(object.name)}: ${escape(value === '?' ? 'uninitialized' : value)}, stored at ${hex(object.address)}">${valueHTML}</button><span class="address-label" data-location="${object.id}"><span>At</span><code>${hex(object.address)}</code><small>${object.size} B</small></span>${pointer}${children}${object.truncated ? '<p class="small muted">Display truncated; execution still uses the full object.</p>' : ''}</div>`;
}
function arrayHTML(array, target, aliases) {
  const elements = array.children.map((child, index) => `<div class="array-element">${objectHTML(child, `${target}:${index}`, aliases)}</div>`).join('');
  return `<div class="memory-window" role="region" tabindex="0" aria-label="Contiguous array elements; scroll for more elements"><div class="array-grid">${elements}</div></div><p class="array-note">${array.size} contiguous bytes${array.truncated ? ` · ${array.count - array.children.length} elements not shown` : ''}</p>`;
}

function renderInspection() {
  const objects = visibleObjects(memory);
  const object = objects.find(item => item.id === inspectedId);
  const panel = $('object-inspector');
  if (!object) inspectedId = null;
  panel.hidden = !object;
  const related = new Set(object ? [object.id] : []);
  if (object) {
    const range = storageRange(object);
    const details = object.kind === 'pointer' ? pointerDetails(object, objects) : null;
    if (details?.target) { related.add(details.target.id); details.peers.forEach(peer => related.add(peer.id)); }
    const incoming = objects.filter(item => item.kind === 'pointer' && item.valid && item.target === object.id);
    incoming.forEach(pointer => related.add(pointer.id));
    let fields = `<div><dt>Stored at</dt><dd>${hex(object.address)}</dd></div><div><dt>Type / size</dt><dd>${escape(object.type)} · ${object.size} B</dd></div>`;
    let explanation = '';
    if (details) {
      fields += `<div><dt>Stores</dt><dd>${details.storedAddress === null ? 'Uninitialized' : details.storedAddress === 0 ? 'nullptr' : hex(details.storedAddress)}</dd></div><div><dt>Target</dt><dd>${details.target ? escape(details.target.name === 'allocated object' ? 'heap value' : details.target.name) : escape(details.state)}</dd></div>`;
      if (details.target) {
        fields += `<div><dt>Value at target</dt><dd>${escape(details.target.initialized === false ? 'Uninitialized' : details.target.display || `${details.target.children.length} members`)}</dd></div>`;
        explanation = details.peers.length ? `${details.peers.map(peer => peer.name).join(', ')} also stores this address. These pointers refer to one object; there is no second copy of its value.` : `The pointer occupies its own storage at ${hex(object.address)}. Its stored address identifies another object.`;
      } else if (details.state === 'dangling or invalid') explanation = `This pointer still stores ${hex(object.value)}, but the target is no longer valid. Deleting an allocation does not set pointers to nullptr. Do not dereference it.`;
      else if (details.state === 'one past end') explanation = 'This address is just beyond the array. It is not another element and cannot be dereferenced.';
      else if (details.state === 'null') explanation = 'nullptr represents no target. Clearing a pointer does not free an allocation.';
    } else {
      fields += `<div><dt>Stored value</dt><dd>${escape(object.initialized === false ? 'Uninitialized' : object.display || `${object.count || object.children.length} elements`)}</dd></div><div><dt>Byte range</dt><dd>${hex(range.start)} – ${hex(range.end)}</dd></div>`;
      const array = objects.find(item => item.kind === 'array' && item.children.some(child => child.id === object.id));
      if (array) explanation = `${hex(array.address)} + ${array.children.findIndex(child => child.id === object.id)} × ${object.size} bytes = ${hex(object.address)}. This element occupies ${object.size} consecutive bytes.`;
      else if (incoming.length) explanation = `${incoming.map(pointer => pointer.name).join(', ')} points here. Writing through those pointers changes this same object.`;
    }
    panel.innerHTML = `<div class="inspector-heading"><h3>${escape(object.name === 'allocated object' ? 'Heap allocation' : object.name)}</h3><button class="quiet" data-close-inspector aria-label="Close memory details">Close</button></div><dl>${fields}</dl>${explanation ? `<p>${escape(explanation)}</p>` : ''}`;
  }
  document.querySelectorAll('[data-object]').forEach(cell => {
    cell.classList.toggle('inspected', cell.dataset.object === inspectedId);
    cell.classList.toggle('related-object', related.has(cell.dataset.object) && cell.dataset.object !== inspectedId);
  });
  document.querySelectorAll('[data-location]').forEach(label => label.classList.toggle('related-address', related.has(label.dataset.location)));
  const names = new Set(objects.filter(item => related.has(item.id) && /^[a-zA-Z_]\w*$/.test(item.name)).map(item => item.name));
  const source = mode === 'guided' ? lesson().source : compiledSource || sandboxSource;
  document.querySelectorAll('.code-line code').forEach((line, index) => {
    const text = source.split('\n')[index] || ' ';
    line.innerHTML = names.size ? text.split(new RegExp(`(\\b(?:${[...names].join('|')})\\b)`, 'g')).map(part => names.has(part) ? `<mark class="code-reference">${escape(part)}</mark>` : escape(part)).join('') : escape(text);
  });
  scheduleConnections();
}

function inspectObject(id) {
  inspectedId = id;
  renderInspection();
  announce('Memory details updated. Stored at identifies this object’s own location.');
}
function renderMemory() {
  clearDropHover();
  const state = memory || emptyMemory();
  const guided = mode === 'guided';
  const canPlace = guided && ready && !solved && !lessonComplete;
  const visibleFrames = state.frames.filter(frame => !frame.library);
  const visibleStatics = state.statics.filter(object => !object.library);
  const frames = [...visibleFrames].reverse().map((frame, index) => `<div class="frame${index ? ' caller' : ''}"${canPlace ? ` data-drop-target="frame:${escape(frame.name)}"` : ''}><div class="frame-heading"><span>${escape(frame.name)}()</span><small>${index === 0 ? 'Active' : 'Caller'}</small></div><div class="frame-body">${frame.objects.map(object => objectHTML(object, `object:${frame.name}:${object.name}`, frame.aliases)).join('') || '<p class="empty-frame">No variables yet.</p>'}</div>${guided ? destination(`frame:${frame.name}`, `${frame.name}() frame`) : ''}</div>`).join('');
  const heap = state.heap.map((object, index) => `<div class="heap-allocation"${canPlace ? ` data-drop-target="heap:${index}"` : ''}><div class="allocation-heading"><span>Heap ${object.kind === 'array' ? 'array' : 'value'} ${index + 1}</span></div>${objectHTML(object, `heap:${index}`)}</div>`).join('');
  const stackIcon = '<svg class="region-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4"/></svg>';
  const heapIcon = '<svg class="region-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="8" width="7" height="7" rx="1"/><rect x="4" y="15" width="7" height="7" rx="1"/></svg>';
  $('memory').classList.toggle('placing', canPlace && chosen !== null);
  $('memory').innerHTML = `<section class="stack-region"${canPlace ? ' data-region-target="stack"' : ''}><div class="region-header"><h3 class="region-title">${stackIcon}<span>Stack</span></h3><small class="region-note">Locals end on return</small></div>${guided ? destination('stack', 'Add a function to the stack') : ''}${frames || '<div class="empty-region"><strong>No functions on the stack</strong></div>'}</section><section class="heap-region"${canPlace ? ' data-region-target="heap"' : ''}><div class="region-header"><h3 class="region-title">${heapIcon}<span>Heap</span></h3><small class="region-note">Stays until freed</small></div>${heap || (guided && ready && !lessonComplete ? '' : '<div class="empty-region"><strong>No heap memory in use</strong></div>')}${guided ? destination('heap', 'Add memory to the heap') : ''}</section>${visibleStatics.length ? `<details class="static-region"><summary>Global variables (${visibleStatics.length})</summary><p>These variables exist for the whole program.</p>${visibleStatics.map(object => objectHTML(object, `static:${object.name}`)).join('')}</details>` : ''}${state.atEnd && state.heap.length ? `<div class="leak-warning">Memory leak: ${state.heap.length} allocation${state.heap.length === 1 ? '' : 's'} remain after the program returned. Ending a frame does not free dynamic storage.</div>` : ''}`;
  $('unknown-key').hidden = !JSON.stringify([visibleFrames, state.heap, visibleStatics]).includes('"initialized":false');
  if (canPlace) {
    const targets = $('memory').querySelectorAll('.drop-zone, .frame[data-drop-target], .heap-allocation[data-drop-target], .value-cell[data-target]');
    targets.forEach((target, index) => {
      // Every destination has the same quiet border; nearby boxes animate independently.
      const mask = `drop-wave-${index}`;
      target.classList.add('drop-cue');
      target.insertAdjacentHTML('beforeend', `<svg class="target-outline" aria-hidden="true" focusable="false"><defs><mask id="${mask}" maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%"><rect class="target-sweep" pathLength="100"/></mask></defs><rect class="target-underlay"/><rect class="target-base"/><rect class="target-wave" mask="url(#${mask})"/></svg>`);
    });
  }
  renderInspection();
  connectionResizeObserver.disconnect();
  [$('memory-canvas'), $('memory'), ...$('memory').querySelectorAll('.value-cell, .frame, .heap-allocation, .memory-window')].forEach(element => connectionResizeObserver.observe(element));
  scheduleConnections();
  updateSelection();
  refreshProximity();
}
let connectionFrame = null;
function scheduleConnections() {
  if (connectionFrame !== null) return;
  connectionFrame = requestAnimationFrame(() => { connectionFrame = null; drawConnections(); });
}
function drawConnections() {
  const svg = $('connections'); svg.innerHTML = '<defs><marker id="arrow" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8" fill="context-stroke"/></marker></defs>';
  const bounds = $('memory-canvas').getBoundingClientRect();
  const rectangle = element => {
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const window = element.closest('.memory-window')?.getBoundingClientRect();
    const left = Math.max(box.left, window?.left ?? box.left), right = Math.min(box.right, window?.right ?? box.right);
    if (right - left < 4) return null;
    return { left: left - bounds.left, right: right - bounds.left, top: box.top - bounds.top, bottom: box.bottom - bounds.top };
  };
  const boxes = new Map([...$('memory').querySelectorAll('.value-cell, .object-name, .object-type, .alias, .address-label code, .address-label>span, .address-label small, .frame-heading>span, .frame-heading small, .allocation-heading>span, .allocation-heading small, .array-note, .region-title>span')].map(element => [element, rectangle(element)]).filter(([, box]) => box));
  const objects = visibleObjects(memory);
  for (const object of objects.filter(object => object.kind === 'pointer' && object.target && object.valid && !object.onePast)) {
    const from = $('memory').querySelector(`[data-object="${object.id}"]`), to = $('memory').querySelector(`[data-object="${object.target}"]`);
    const source = boxes.get(from), target = boxes.get(to);
    if (!source || !target) continue;
    const points = routeConnection({ source, target, obstacles: [...boxes].filter(([element]) => element !== from && element !== to).map(([, box]) => box), width: bounds.width, height: bounds.height });
    if (!points) continue;
    const path = connectionPath(points), start = points[0];
    const highlighted = inspectedId === object.id || inspectedId === object.target;
    svg.insertAdjacentHTML('beforeend', `<path d="${path}" fill="none" stroke="#111b2b" stroke-width="5" stroke-linejoin="round"/><path data-pointer="${object.id}" data-target-object="${object.target}" data-route="${escape(JSON.stringify(points))}" d="${path}" fill="none" stroke="${highlighted ? '#ffffff' : '#aacbff'}" stroke-width="${highlighted ? 2.8 : 1.7}" stroke-linejoin="round" marker-end="url(#arrow)"/><circle cx="${start.x}" cy="${start.y}" r="3" fill="#aacbff"/>`);
  }
}

function render() {
  const guided = mode === 'guided';
  document.body.classList.toggle('sandbox', !guided);
  document.body.classList.toggle('show-addresses', showAddresses);
  $('toggle-addresses').textContent = showAddresses ? 'Hide locations' : 'Show locations';
  $('toggle-addresses').setAttribute('aria-pressed', showAddresses);
  $('cancel-choice').hidden = !guided || (chosen === null && !selectedDestination) || solved;
  $('example-nav').hidden = guided;
  $('progress').hidden = !guided;
  $('guided-tab').classList.toggle('active', guided); $('guided-tab').setAttribute('aria-pressed', guided);
  $('sandbox-tab').classList.toggle('active', !guided); $('sandbox-tab').setAttribute('aria-pressed', !guided);
  $('title').textContent = guided ? pathNames[lessonIndex] : 'Sandbox';
  $('sandbox-controls').hidden = guided; $('sandbox-summary').hidden = guided; $('move').hidden = !guided || lessonComplete;
  $('completion').hidden = !guided || !lessonComplete;
  $('code-lines').hidden = !guided && editing; $('editor').hidden = guided || !editing;
  $('edit-code').hidden = guided || editing;
  const reviewing = guided && lessonComplete && reviewIndex !== null;
  $('code-lines').innerHTML = codeHTML(guided ? lesson().source : compiledSource || sandboxSource, reviewing ? lesson().steps[reviewIndex].line : guided && ready && !lessonComplete ? currentStep().line : !dirty ? memory?.line : null);
  const line = guided && !lessonComplete ? currentStep()?.line : memory?.line;
  $('line-caption').textContent = reviewing ? `After step ${reviewIndex + 1}` : line ? `Line ${line}` : guided && lessonComplete ? 'Complete' : '';
  $('review').hidden = !reviewing;
  if (reviewing) {
    const steps = lesson().steps;
    $('review').innerHTML = `<p class="review-label">Review a step</p><div class="review-steps">${steps.map((_, index) => `<button class="review-step${index === reviewIndex ? ' active' : ''}" data-review="${index}" aria-pressed="${index === reviewIndex}">${index + 1}</button>`).join('')}</div><p class="review-explanation">Line ${steps[reviewIndex].line}: ${escape(steps[reviewIndex].explanation)}</p>`;
  }
  $('engine-status').hidden = guided;
  $('editor-note').hidden = guided || !dirty;
  $('editor-note').textContent = 'Compile to update memory.';
  if (guided) {
    const count = lessonComplete ? lesson().steps.length : cursor + (solved ? 1 : 0);
    $('progress-label').textContent = `Step ${Math.min(cursor + 1, lesson().steps.length)} of ${lesson().steps.length}${lessonComplete ? ' · complete' : ''}`;
    $('progress-bar').max = lesson().steps.length; $('progress-bar').value = count;
    if (ready && !lessonComplete) {
      const step = currentStep(), steps = lesson().steps;
      let first = cursor, last = cursor;
      while (first > 0 && steps[first - 1].line === step.line) first--;
      while (last < steps.length - 1 && steps[last + 1].line === step.line) last++;
      const text = lesson().source.split('\n')[step.line - 1].trim();
      $('instruction').innerHTML = `<span class="prompt-line">Line ${step.line}</span><code class="prompt-code">${escape(text)}</code>${last > first ? `<span class="prompt-part">Part ${cursor - first + 1} of ${last - first + 1}</span>` : ''}`;
    } else $('instruction').textContent = 'Preparing your lesson…';
    // When every piece shares an action title, emphasize the part that differs.
    $('choices').classList.toggle('subject-first', ready && new Set(choiceOrder.map(index => describePiece(currentStep().choices[index]).title)).size === 1);
    $('choices').innerHTML = ready ? choiceOrder.map(index => {
      const label = currentStep().choices[index];
      const piece = describePiece(label);
      const content = `<span class="piece-title">${escape(piece.title)}</span><span class="piece-subject">${piece.subjectType ? `<span>${escape(piece.subjectType)}</span>` : ''}<code>${escape(piece.subject)}</code></span>${pieceVisual(piece)}`;
      return `<button class="choice${chosen === index ? ' selected' : ''}" data-choice="${index}" draggable="${!solved}" aria-label="${escape(pieceName(piece))}" aria-pressed="${chosen === index}"${solved ? ' disabled' : ''}><span class="drag-grip" aria-hidden="true">⠿</span>${content}</button>`;
    }).join('') : '';
    $('feedback').textContent = feedback; $('feedback').className = `feedback ${feedbackKind}`;
    $('hint').disabled = !ready || solved;
    $('choices').hidden = solved || lessonComplete;
    $('solved-note').hidden = !solved || lessonComplete;
    if (solved && !lessonComplete) {
      $('solved-note').style.minHeight = `${trayHeight}px`;
      $('solved-note').innerHTML = `<strong>Correct</strong><p>${escape(currentStep().explanation)}</p>`;
      $('feedback').textContent = ''; $('feedback').className = 'feedback';
    }
    document.querySelector('.tray-header').hidden = lessonComplete;
    $('next').disabled = !ready || !solved;
    $('next').textContent = cursor === lesson().steps.length - 1 ? 'Finish exercise' : 'Continue';
    $('hint-text').textContent = currentStep()?.hint || '';
    $('interaction-help').textContent = trayHelp();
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
  selectedDestination = null; reviewIndex = null;
  running = false; busy = false; feedback = ''; feedbackKind = ''; memory = emptyMemory(); inspectedId = null; changedObjects.clear(); $('hint-text').hidden = true;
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
  if (selectedDestination) {
    const destination = document.querySelector(selectedDestination.selector);
    chosen = index;
    inspectedId = null; renderInspection(); updateSelection();
    const target = destination && placementTarget(destination);
    if (target) place(targetName(target));
    else resetSelection();
    return;
  }
  chosen = chosen === index ? null : index;
  clearDropHover();
  if (chosen !== null) inspectedId = null;
  renderInspection();
  updateSelection();
  announce(chosen === null ? 'Selection canceled.' : `Selected ${pieceName(describePiece(currentStep().choices[chosen]))}. Choose its destination.`);
}
function trayHelp() {
  if (solved) return '';
  if (selectedDestination) return `${selectedDestination.label} selected. Choose a piece.`;
  return chosen === null ? 'Drag or tap a piece, then tap where it goes' : 'Now tap or drop it where it goes';
}
function updateSelection() {
  // Preserve focus and dragged DOM nodes while updating either selection order.
  const destination = selectedDestination && document.querySelector(selectedDestination.selector);
  if (selectedDestination && !destination) selectedDestination = null;
  document.querySelectorAll('[data-choice]').forEach(button => {
    const selected = Number(button.dataset.choice) === chosen;
    button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', selected);
  });
  $('memory').querySelectorAll('.drop-cue').forEach(target => {
    target.classList.toggle('destination-selected', target === destination);
    if (target.matches('button')) target.setAttribute('aria-pressed', !!selectedDestination && targetName(target) === selectedDestination.target);
  });
  $('memory').classList.toggle('placing', chosen !== null || !!selectedDestination);
  $('cancel-choice').hidden = mode !== 'guided' || solved || (chosen === null && !selectedDestination);
  $('interaction-help').textContent = trayHelp();
  refreshProximity();
}
function selectDestination(target) {
  const selector = target.matches('.value-cell') ? `[data-object="${CSS.escape(target.dataset.object)}"]`
    : target.matches('.frame') ? `.frame[data-drop-target="${CSS.escape(targetName(target))}"]`
    : target.matches('.heap-allocation') ? `.heap-allocation[data-drop-target="${CSS.escape(targetName(target))}"]`
    : `.drop-zone[data-target="${CSS.escape(targetName(target))}"]`;
  if (selectedDestination?.selector === selector) { cancelSelection(); return; }
  const label = target.matches('.frame') ? `${target.querySelector('.frame-heading>span').textContent} frame`
    : target.matches('.heap-allocation') ? target.querySelector('.allocation-heading>span').textContent
    : target.matches('.drop-zone') ? target.querySelector('strong').textContent
    : target.parentElement.querySelector('.object-name')?.textContent || 'Array';
  selectedDestination = { selector, target: targetName(target), label };
  updateSelection();
  announce(`${label} selected. Choose a piece to place here.`);
}
function resetSelection() {
  chosen = null; selectedDestination = null; inspectedId = null;
  clearDropHover(); renderInspection(); updateSelection();
}
function cancelSelection() {
  resetSelection(); announce('Selection canceled.');
}
function place(target) {
  const result = validateMove({ mode, ready, solved, choice: chosen, target, step: currentStep() });
  if (!result.accepted) {
    if (result.reason === 'locked') return;
    feedback = result.reason === 'selection' ? 'Select or drag a piece first.' : result.reason === 'action' ? currentStep().errors?.[chosen] || 'That piece does not match the highlighted line. Compare its effect with the code.' : 'This piece does not change that destination. Compare the code with the memory diagram.';
    $('hint-text').hidden = true;
    feedbackKind = 'error'; $('feedback').textContent = feedback; $('feedback').className = 'feedback error';
    resetSelection(); announce(`${feedback} Selection cleared.`); return;
  }
  trayHeight = $('choices').offsetHeight;
  solved = true; chosen = null; selectedDestination = null; updateMemory(prepared.checkpoints[cursor]); feedback = currentStep().explanation; feedbackKind = 'success';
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
    const live = prepared.checkpoints.findLastIndex(state => state.frames.some(frame => !frame.library));
    reviewIndex = live < 0 ? prepared.checkpoints.length - 1 : live;
    memory = prepared.checkpoints[reviewIndex]; changedObjects.clear();
    renderSelect(); render(); $('next-lesson').focus({ preventScroll: true }); return;
  }
  cursor++; solved = false; chosen = null; selectedDestination = null; feedback = ''; feedbackKind = ''; choiceOrder = shuffledPieces();
  changedObjects.clear();
  $('hint-text').hidden = true; render(); document.querySelector('[data-choice]')?.focus({ preventScroll: true });
}

function enterSandbox(useLesson = false) {
  chosen = null; selectedDestination = null;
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
  chosen = null; selectedDestination = null; selectChoice(Number(button.dataset.choice));
  event.dataTransfer.setData('text/plain', `${lesson().id}:${cursor}:${chosen}`); event.dataTransfer.effectAllowed = 'move';
});
function placementTarget(element) {
  const region = element.closest('[data-region-target]');
  const frame = element.closest('.frame[data-drop-target]');
  const label = chosen === null ? '' : currentStep().choices[chosen];
  const piece = describePiece(label);
  // Route by the selected piece's meaning and visible objects, never the answer.
  if (piece.visual === 'add-frame' && region?.dataset.regionTarget === 'stack') return region.querySelector(':scope > .drop-zone');
  if (piece.operation === 'allocate' && region?.dataset.regionTarget === 'heap') return region.querySelector(':scope > .drop-zone');
  if (/^(Remove|Keep) .* (from|on) stack$/.test(label) && frame) return frame;
  if (/^delete(?:\[\])? /.test(label)) {
    const allocation = element.closest('.heap-allocation[data-drop-target]');
    if (allocation) return allocation;
  }
  if (frame && ['value', 'pointer'].includes(piece.visual) && /^\w+$/.test(piece.subject)) {
    const exists = [...frame.querySelectorAll('[data-variable]')].some(object => object.dataset.variable === piece.subject);
    if (!exists) return frame;
  }
  const target = element.closest('[data-target], [data-drop-target]');
  return target?.matches('.object') ? target.querySelector(':scope > .value-cell') : target;
}
const targetName = element => element.dataset.target || element.dataset.dropTarget || element.dataset.regionTarget;
let hoveredDrop = null;
let nearbyCues = new Set(), proximityPoint = null;
function setNearbyCues(targets) {
  const next = new Set(targets);
  for (const target of nearbyCues) if (!next.has(target)) target.classList.remove('cue-near');
  for (const target of next) if (!nearbyCues.has(target)) target.classList.add('cue-near');
  nearbyCues = next;
}
function limitNestedCues(candidates) {
  const selected = $('memory').querySelector('.destination-selected');
  const selectedParent = selected?.parentElement.closest('.drop-cue');
  const outer = [], groups = new Map();
  for (const candidate of candidates) {
    const parent = candidate.element.parentElement.closest('.drop-cue');
    if (!parent) { outer.push(candidate.element); continue; }
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(candidate);
  }
  for (const [parent, children] of groups) {
    // A selected inner box occupies this slot; otherwise use the closest visible child.
    const winner = selectedParent === parent ? children.find(child => child.element === selected)
      : children.sort((a, b) => a.gap - b.gap || a.area - b.area)[0];
    if (winner) outer.push(winner.element);
  }
  return outer;
}
function refreshProximity() {
  if (mode !== 'guided' || !ready || solved || lessonComplete) { setNearbyCues([]); return; }
  if (!proximityPoint) {
    const focused = document.activeElement.closest('.drop-cue');
    setNearbyCues(limitNestedCues(focused ? [{ element: focused, gap: 0, area: 0 }] : [])); return;
  }
  const { x, y } = proximityPoint;
  const distance = box => Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
  const candidates = [...$('memory').querySelectorAll('.drop-cue')].flatMap(element => {
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return [];
    const window = element.closest('.memory-window')?.getBoundingClientRect();
    const left = Math.max(box.left, window?.left ?? box.left), right = Math.min(box.right, window?.right ?? box.right);
    if (right <= left) return [];
    const gap = distance({ left, right, top: box.top, bottom: box.bottom });
    return gap <= 40 ? [{ element, gap, area: (right - left) * box.height }] : [];
  });
  // Outer boxes respond independently; inner siblings share one highlight slot per container.
  setNearbyCues(limitNestedCues(candidates));
}
function trackProximity(event) { proximityPoint = { x: event.clientX, y: event.clientY }; refreshProximity(); }
function clearProximity() { proximityPoint = null; setNearbyCues([]); }
function setDropHover(target) {
  if (target === hoveredDrop) return;
  hoveredDrop?.classList.remove('drop-hover');
  hoveredDrop = target;
  hoveredDrop?.classList.add('drop-hover');
}
function clearDropHover() { setDropHover(null); }
$('memory').addEventListener('click', event => {
  if (mode === 'guided' && ready && !solved && !lessonComplete && chosen === null) {
    const target = placementTarget(event.target);
    if (!target) return;
    const object = event.target.closest('[data-inspect], [data-inspect-object]');
    if (object) inspectObject(object.dataset.inspect || object.dataset.inspectObject);
    else { inspectedId = null; renderInspection(); }
    selectDestination(target); return;
  }
  if (mode !== 'guided' || solved) {
    const object = event.target.closest('[data-inspect], [data-inspect-object]');
    if (object) { inspectObject(object.dataset.inspect || object.dataset.inspectObject); return; }
  }
  const target = placementTarget(event.target); if (target) place(targetName(target));
});
$('memory').addEventListener('dragover', event => {
  const target = chosen !== null && !solved ? placementTarget(event.target) : null;
  setDropHover(target);
  if (!target) return;
  event.preventDefault(); event.dataTransfer.dropEffect = 'move';
});
$('memory').addEventListener('dragleave', event => {
  // Let the next dragover resolve child transitions without clearing a stable destination.
  if (event.relatedTarget && !$('memory').contains(event.relatedTarget)) clearDropHover();
});
$('memory').addEventListener('scroll', () => { scheduleConnections(); refreshProximity(); }, true);
$('memory').addEventListener('drop', event => { event.preventDefault(); const target = placementTarget(event.target); clearDropHover(); if (!target) return; if (event.dataTransfer.getData('text/plain') === `${lesson().id}:${cursor}:${chosen}`) place(targetName(target)); });
document.addEventListener('dragend', clearDropHover);
document.addEventListener('dragend', clearProximity);
document.addEventListener('pointermove', trackProximity);
document.addEventListener('dragover', trackProximity);
document.addEventListener('pointerout', event => { if (!event.relatedTarget) clearProximity(); });
document.addEventListener('focusin', event => {
  proximityPoint = null;
  refreshProximity();
});
window.addEventListener('blur', clearProximity);
document.addEventListener('dragover', event => { if (!$('memory').contains(event.target)) clearDropHover(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && mode === 'guided' && (chosen !== null || selectedDestination) && !document.querySelector('dialog[open]')) cancelSelection(); });
$('next').addEventListener('click', continueLesson);
$('lesson-path').addEventListener('click', event => { const button = event.target.closest('[data-lesson]'); if (button) { if (mode === 'sandbox') sandboxSource = $('editor').value; loadLesson(Number(button.dataset.lesson)); } });
$('toggle-addresses').addEventListener('click', () => { showAddresses = !showAddresses; render(); });
$('cancel-choice').addEventListener('click', cancelSelection);
$('object-inspector').addEventListener('click', event => { if (event.target.closest('[data-close-inspector]')) { const oldId = inspectedId; inspectedId = null; renderInspection(); document.querySelector(`[data-object="${oldId}"]`)?.focus({ preventScroll: true }); } });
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
    copy: copyExample,
    leak: 'int main() {\n  int* p = new int(7);\n  p = nullptr;\n  return 0;\n}',
    null: 'int main() {\n  int* p = nullptr;\n  *p = 9;\n  return 0;\n}',
    input: '#include <iostream>\nusing namespace std;\n\nint main() {\n  int count = 0;\n  cin >> count;\n  int* data = new int[count];\n  delete[] data;\n  return 0;\n}'
  };
  const source = presets[event.target.value] || lessons[Number(event.target.value)]?.source;
  if (!source) return;
  $('editor').value = source; $('editor').dispatchEvent(new Event('input')); editing = true; render();
});
$('completion').addEventListener('click', event => {
  const button = event.target.closest('[data-review]');
  if (!button) return;
  reviewIndex = Number(button.dataset.review); memory = prepared.checkpoints[reviewIndex]; inspectedId = null; render();
});
const connectionResizeObserver = new ResizeObserver(() => { scheduleConnections(); refreshProximity(); });
loadLesson();
