import catalog from '../content/puzzles.json';
import { describePiece, pieceName } from './pieces.js';
import { validateMove } from './interaction.js';
import workerURL, { workerType } from './worker-url.js';
import { formatAddress, formatOffset, formatType, visibleObjects, storageRange, pointerDetails, objectLabels, valueText, rememberStorage, pointerSummary } from './memory-view.js';
import { routeConnection, connectionPath } from './connection-layout.js';
import { highlightLines } from './cpp-highlight.js';
import { createApiClient, levelIdFor } from './api.js';
import { startShell } from './shell.js';
import { createTreasureGame } from './treasure.js';
import { createLeakGame, showLeakSync } from './memory-leaks.js';
import { startLeakAuthor } from './leak-author.js';
import { createLeakLevelStore } from './leak-logic.js';
import { createGameClient } from './game-api.js';
import leakContent from '../content/memory-leaks.json';
import { startAuthor } from './author.js';
import { createLocalLevelStore, createRemoteLevelStore } from './level-store.js';
import { PROGRESS_KEY } from './auth.js';

// Built-in lessons plus whatever instructors have published. All use the same format.
const lessons = [...catalog.lessons];
const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
const hex = formatAddress;
const emptyMemory = () => ({ frames: [], heap: [], statics: [], unreachable: [], events: [], output: '', steps: 0 });
function readStorage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function saveStorage(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage is optional. */ } }
const completed = new Set();
let completedKey = PROGRESS_KEY;
// Published levels load after this runs, so unknown IDs are kept rather than filtered out.
function loadCompleted(key) {
  completedKey = key; completed.clear();
  const stored = readStorage(key, []);
  if (Array.isArray(stored)) for (const id of stored) if (typeof id === 'string') completed.add(id);
}
loadCompleted(completedKey);
const counted = () => lessons.filter(item => !item.preview);
const doneCount = () => counted().filter(item => completed.has(item.id)).length;
let mode = 'guided', lessonIndex = 0, prepared = null, cursor = 0, solved = false, chosen = null, memory = emptyMemory();
let selectedDestination = null;
let lessonComplete = false, ready = false, busy = false, running = false, runnable = false, dirty = true, editing = true;
let compiledSource = '', sandboxSource = lessons[0].source, feedback = '', feedbackKind = '', generation = 0;
let notes = [], sandboxMessage = '', fatal = false;
let choiceOrder = [];
let showAddresses = true, inspectedId = null, changedObjects = new Set();
// Sandbox snapshots already received from the worker; stepping back only changes which one is shown.
let history = [], historyIndex = -1;
// Address → region of objects seen in this run, so a dangling pointer can say what happened.
let storageRegions = new Map();
let view = { objects: [], labels: new Map(), via: new Map() };
const copyExample = 'int main() {\n  int* first = new int(5);\n  int* copy = first;\n  *copy = 9;\n  delete first;\n  return 0;\n}';
// Short navigation captions for the original lessons; other lessons use their own fields.
const navCaptions = { frames: 'Function frames', placement: 'Stack & heap', aliases: 'Pointers & aliases', arrays: 'Dynamic arrays', lifetime: 'Memory lifetime' };
const navName = item => item.navTitle || item.shortTitle || navCaptions[item.id] || item.title;
let reviewIndex = null, trayHeight = 0;
const lesson = () => lessons[lessonIndex];
const currentStep = () => lesson().steps[cursor];
const announce = text => { $('announcement').textContent = text; };
const pad = (number, width) => String(number).padStart(width, '0');
function shuffledPieces() {
  const order = currentStep().choices.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// Backend recording is optional and asynchronous; local feedback never waits for it.
const remoteProgress = new Map();
const syncLabels = { offline: 'Offline', saving: 'Saving…', saved: 'Saved', failed: 'Not saved' };
const syncTitles = { offline: 'Progress is stored in this browser only.', saving: 'Recording your last move.', saved: 'Your moves are recorded.', failed: 'A move could not be recorded. Your lesson continues normally.' };
const api = createApiClient({
  onStatus: status => {
    const element = $('sync-status');
    element.textContent = syncLabels[status]; element.dataset.state = status; element.title = syncTitles[status];
  },
  onProgress: items => {
    let added = false;
    for (const item of items) {
      if (!item?.levelId) continue;
      remoteProgress.set(item.levelId, item);
      // A lesson finished on another device counts here too, for the same content version.
      const finished = item.completed && lessons.find(entry => !entry.preview && levelIdFor(entry.id) === item.levelId && (entry.version ?? catalog.version) === item.levelVersion);
      if (finished && !completed.has(finished.id)) { completed.add(finished.id); added = true; }
    }
    if (added) { saveStorage(completedKey, [...completed]); shell?.refreshHome(); }
    if (items.length) renderSelect();
  }
});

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

function lessonProgressNote(item) {
  const remote = remoteProgress.get(levelIdFor(item.id));
  if (!remote || remote.levelVersion !== (item.version ?? catalog.version)) return '';
  if (remote.completed) return ' · saved ✓';
  const reached = Math.round((remote.bestScore || 0) * item.steps.length / 100);
  return reached ? ` · saved ${reached}/${item.steps.length}` : '';
}
function renderSelect() {
  const width = String(lessons.length).length < 2 ? 2 : String(lessons.length).length;
  if (mode === 'guided') {
    $('select-label').textContent = 'Learning objective';
    $('lesson-select').innerHTML = lessons.map((item, index) => `<option value="${index}">${pad(index + 1, width)} / ${pad(lessons.length, width)} · ${escape(item.title)}${completed.has(item.id) ? ' ✓' : ''}</option>`).join('');
    $('lesson-select').value = lessonIndex;
  } else {
    $('select-label').textContent = 'Example';
    $('lesson-select').innerHTML = `<option value="current">Current code</option><option value="copy">Pointer copy &amp; shared target</option>${lessons.map((item, index) => `<option value="${index}">${escape(item.title)}</option>`).join('')}<option value="leak">Lost heap address</option><option value="null">Null pointer access</option><option value="input">Runtime array size from input</option>`;
    $('lesson-select').value = 'current';
  }
  $('saved-progress').textContent = `${doneCount()} of ${counted().length} objectives complete`;
  $('lesson-path').innerHTML = lessons.map((item, index) => {
    const active = mode === 'guided' && index === lessonIndex, done = completed.has(item.id), remote = lessonProgressNote(item);
    return `<button class="path-item${active ? ' active' : ''}${done ? ' done' : ''}" data-lesson="${index}" aria-label="Objective ${index + 1}: ${escape(navName(item))}${done ? ', completed' : ''}${remote ? `, ${escape(remote.slice(3))}` : ''}"${active ? ' aria-current="step"' : ''}><span class="path-number">${done ? '✓' : index + 1}</span><span class="path-name">${escape(navName(item))}<small>${item.steps.length} steps${done ? ' · completed' : ''}${escape(remote)}</small></span></button>`;
  }).join('');
  // On narrow screens the list scrolls sideways; keep the active lesson in view without moving the page.
  const path = $('lesson-path'), active = path.querySelector('.active');
  if (active && path.scrollWidth > path.clientWidth) path.scrollLeft = Math.max(0, active.offsetLeft - path.offsetLeft - (path.clientWidth - active.offsetWidth) / 2);
}

function currentSource() { return mode === 'guided' ? lesson().source : compiledSource || sandboxSource; }
// Identifiers to mark in the source: names of inspected/related objects.
let markedNames = new Set();
function codeHTML(source, activeLine, applied = false) {
  const highlighted = highlightLines(source, markedNames);
  return source.split('\n').map((line, index) => {
    const active = index + 1 === activeLine;
    return `<div class="code-line${active ? ' active' : ''}${active && applied ? ' applied' : ''}" data-line="${index + 1}"${active ? ' aria-current="step"' : ''}><span class="line-number">${index + 1}</span><code>${highlighted[index] || ' '}</code>${active ? '<span class="line-marker" aria-hidden="true">▶</span>' : ''}</div>`;
  }).join('');
}
function pieceVisual(piece) {
  if (piece.visual === 'value') return `<span class="piece-payload" aria-hidden="true"><span class="piece-number">${escape(piece.payload)}</span></span>`;
  if (piece.visual === 'pointer' || piece.visual === 'alias') return `<span class="piece-payload piece-detail piece-${piece.visual}" aria-hidden="true"><span>${piece.visual === 'alias' ? 'Names' : 'Target'}</span><code>${escape(piece.payload).replace(/ at (0x[0-9a-f]+)$/, ' <span class="piece-at">at $1</span>')}</code></span>`;
  if (piece.visual === 'array') return `<span class="piece-payload piece-detail piece-array" aria-hidden="true"><strong>${escape(piece.payload)}</strong><span>elements</span></span>`;
  return '';
}
function destination(target, text) {
  if (!ready || lessonComplete) return '';
  const title = target === 'stack' ? 'New function' : target === 'heap' ? 'New heap object' : 'New variable';
  const caption = target === 'stack' ? 'Drop a function call here' : target === 'heap' ? 'Drop newly allocated memory here' : `Drop into <code>${escape(target.slice(6))}()</code>`;
  if (solved) return `<div class="drop-zone inactive${target.startsWith('frame:') ? ' variable-zone' : ''}" aria-hidden="true"><strong>${title}</strong><span>${caption}</span></div>`;
  return `<button class="destination drop-zone${target.startsWith('frame:') ? ' variable-zone' : ''}" data-target="${escape(target)}" data-label="${escape(title)}" aria-label="${escape(text)}"><strong>${title}</strong><span>${caption}</span></button>`;
}
// Object kinds drive tile colors; shape and text carry the same information.
function objectKind(object, region, inArray) {
  if (object.kind === 'pointer') return 'pointer';
  if (object.kind === 'array') return 'array';
  if (inArray) return 'element';
  return region === 'heap' ? 'heap' : 'value';
}
function objectHTML(object, target, aliases = [], region = 'stack', inArray = false) {
  const interactive = mode === 'guided' && ready && !solved;
  const label = view.labels.get(object.id) || (object.name === 'allocated object' ? '' : object.name);
  const unknown = object.initialized === false && !object.children.length;
  const value = valueText(object);
  const type = formatType(object.type);
  const summary = object.kind === 'pointer' && !unknown ? pointerSummary(object, view.objects, view.labels, storageRegions) : null;
  const kind = objectKind(object, region, inArray);
  const aliasNames = aliases.filter(alias => alias.target === object.id).map(alias => alias.name);
  const classes = ['value-cell', `kind-${kind}`, interactive && 'destination', object.kind === 'pointer' && 'pointer-value', object.kind === 'array' && 'array-parent',
    unknown && 'unknown', object.initialized && !object.valid && 'invalid', summary && `pointer-${summary.state}`, aliasNames.length && 'has-alias',
    changedObjects.has(object.id) && 'changed'].filter(Boolean).join(' ');
  const shownName = view.via.has(object.id) ? `heap ${type}` : label || 'unnamed';
  const data = `data-object="${object.id}" data-inspect="${object.id}" data-name="${escape(object.name)}" data-address="${object.address}" data-label="${escape(shownName)}"${interactive ? ` data-target="${escape(target)}"` : ''}`;
  const binding = aliasNames.map(name => `<span class="alias" title="Reference: another name for ${escape(shownName)}">${escape(name)} ≡ ${escape(shownName)}</span>`).join('');
  const truncated = object.truncated ? '<p class="small muted">Display truncated; execution still uses the full object.</p>' : '';
  if (object.kind === 'array' && object.children.length) {
    const via = view.via.get(object.id);
    const heading = `<div class="object-header array-header"><button class="${classes}" ${data} aria-label="Inspect ${escape(type)} array${label ? ` ${escape(label)}` : ''}, ${object.size} bytes, starting at ${hex(object.address)}">${escape(type)}</button>${label && !via ? `<span class="object-name">${escape(label)}</span>` : ''}${via ? `<span class="array-via">reached through <code>${escape(via)}</code></span>` : ''}${binding}${arrayNote(object)}</div>`;
    return `<div class="object array-object" data-inspect-object="${object.id}"${interactive ? ` data-drop-target="${escape(target)}"` : ''}>${heading}${arrayHTML(object, target, aliases, region)}${truncated}</div>`;
  }
  let valueHTML = escape(value);
  if (summary) {
    valueHTML = `<span class="pointer-store-label">stores</span><code class="pointer-number">${hex(object.value)}</code><span class="pointer-target-label">${escape(summary.text)}</span>`;
  }
  const ariaValue = unknown ? 'uninitialized' : summary ? `stores ${hex(object.value)}, ${summary.text.replace('→', 'points to')}` : value;
  const children = object.children.length ? `<div class="nested">${object.children.map((child, index) => objectHTML(child, `${target}:${index}`, aliases, region)).join('')}</div>` : '';
  const via = view.via.get(object.id);
  const nameHTML = label ? `<span class="object-name">${escape(label)}</span>` : via ? `<span class="array-via">reached through <code>${escape(via)}</code></span>` : '<span class="object-name unnamed">unnamed</span>';
  const header = inArray ? `<div class="object-header">${nameHTML}</div>` : `<div class="object-header"><span class="object-type">${escape(type)}</span>${nameHTML}${binding}</div>`;
  return `<div class="object" data-inspect-object="${object.id}"${interactive ? ` data-drop-target="${escape(target)}" data-variable="${escape(object.name)}"` : ''}>${header}<button class="${classes}" ${data} aria-label="${escape(shownName)}: ${escape(ariaValue)}, ${object.size} bytes stored at ${hex(object.address)}"${inArray ? ` data-size="${object.size} B"` : ''}>${valueHTML}</button><span class="address-label" data-location="${object.id}"><span>At</span><code>${hex(object.address)}</code><small>${object.size} B</small></span>${children}${truncated}</div>`;
}
function arrayHTML(array, target, aliases, region) {
  const longest = Math.max(...array.children.map(child => (view.labels.get(child.id) || child.name).length), 4);
  const elements = array.children.map((child, index) => `<div class="array-element">${objectHTML(child, `${target}:${index}`, aliases, region, true)}</div>`).join('');
  return `<div class="memory-window" role="region" tabindex="0" aria-label="Contiguous array elements; scroll for more elements"><div class="array-grid" style="--label-ch:${longest}">${elements}</div></div>`;
}
// The contiguity caption sits above the cells, leaving the space below them free for arrows.
function arrayNote(array) {
  const elementSize = array.children[0]?.size;
  const layout = elementSize && array.count ? ` (${array.count} × ${elementSize} B)` : '';
  return `<p class="array-note">${array.size} contiguous bytes${layout}: <code>${hex(array.address)}</code>–<code>${hex(array.address + array.size - 1)}</code>${array.truncated ? ` · ${array.count - array.children.length} elements not shown` : ''}</p>`;
}

function displayName(object) {
  if (!object) return '';
  const label = view.labels.get(object.id);
  const via = view.via.get(object.id);
  if (object.name === 'allocated object') return via ? `heap ${formatType(object.type)} (through ${via})` : `heap ${formatType(object.type)}`;
  return label || object.name;
}
function renderInspection() {
  const objects = view.objects;
  const object = objects.find(item => item.id === inspectedId);
  const panel = $('object-inspector');
  if (!object) inspectedId = null;
  panel.hidden = !object;
  const related = new Set(object ? [object.id] : []);
  let pointerTarget = null;
  if (object) {
    const range = storageRange(object);
    const details = object.kind === 'pointer' ? pointerDetails(object, objects) : null;
    if (details?.target) { pointerTarget = details.target.id; related.add(details.target.id); details.peers.forEach(peer => related.add(peer.id)); }
    const incoming = objects.filter(item => item.kind === 'pointer' && item.valid && !item.onePast && item.target === object.id);
    incoming.forEach(pointer => related.add(pointer.id));
    let fields = `<div><dt>Stored at</dt><dd>${hex(object.address)}</dd></div><div><dt>Type / size</dt><dd>${escape(formatType(object.type))} · ${object.size} B</dd></div>`;
    let explanation = '';
    if (details) {
      const summary = pointerSummary(object, objects, view.labels, storageRegions);
      fields += `<div><dt>Stores</dt><dd>${details.storedAddress === null ? 'Uninitialized' : details.storedAddress === 0 ? '0x0 (nullptr)' : hex(details.storedAddress)}</dd></div><div><dt>Target</dt><dd>${details.target ? escape(displayName(details.target)) : escape(summary.text.replace('→ ', ''))}</dd></div>`;
      if (details.target) {
        fields += `<div><dt>Value at target</dt><dd>${escape(details.target.initialized === false ? 'Uninitialized' : valueText(details.target))}</dd></div>`;
        explanation = details.peers.length ? `${details.peers.map(peer => peer.name).join(', ')} also stores this address. These pointers refer to one object; there is no second copy of its value.` : `The pointer occupies its own storage at ${hex(object.address)}. Its stored address, ${hex(object.value)}, is where the target begins.`;
      } else if (details.state === 'dangling or invalid') explanation = `This pointer still stores ${hex(object.value)}, but the target is no longer valid. Deleting an allocation does not set pointers to nullptr. Do not dereference it.`;
      else if (details.state === 'one past end') explanation = 'This address is just beyond the array. It is not another element and cannot be dereferenced.';
      else if (details.state === 'null') explanation = 'nullptr means the pointer has no target. Setting a pointer to nullptr does not free an allocation.';
    } else {
      fields += `<div><dt>Stored value</dt><dd>${escape(object.initialized === false ? 'Uninitialized' : valueText(object))}</dd></div><div><dt>Byte range</dt><dd>${hex(range.start)}–${hex(range.end)}</dd></div>`;
      const array = objects.find(item => item.kind === 'array' && item.children.some(child => child.id === object.id));
      if (array) {
        const index = array.children.findIndex(child => child.id === object.id);
        const offset = object.address - array.address;
        // The offset is computed in decimal, then written in hex so the sum is in one base.
        explanation = `${hex(array.address)} + ${index} × ${object.size} B = ${hex(array.address)} + ${formatOffset(offset)} = ${hex(object.address)}. This element occupies ${object.size} consecutive bytes (${offset} bytes after the array start).`;
      } else if (incoming.length) explanation = `${incoming.map(pointer => pointer.name).join(', ')} points here. Writing through those pointers changes this same object.`;
    }
    panel.innerHTML = `<div class="inspector-heading"><h3>${escape(displayName(object))}</h3><button class="quiet" data-close-inspector aria-label="Close memory details">Close</button></div><dl>${fields}</dl>${explanation ? `<p>${escape(explanation)}</p>` : ''}`;
  }
  document.querySelectorAll('[data-object]').forEach(cell => {
    cell.classList.toggle('inspected', cell.dataset.object === inspectedId);
    cell.classList.toggle('related-object', related.has(cell.dataset.object) && cell.dataset.object !== inspectedId);
    cell.classList.toggle('pointer-target', cell.dataset.object === pointerTarget);
  });
  document.querySelectorAll('[data-location]').forEach(label => label.classList.toggle('related-address', related.has(label.dataset.location)));
  markedNames = new Set(objects.filter(item => related.has(item.id) && /^[a-zA-Z_]\w*$/.test(item.name)).map(item => item.name));
  const highlighted = highlightLines(currentSource(), markedNames);
  document.querySelectorAll('.code-line code').forEach((line, index) => { line.innerHTML = highlighted[index] || ' '; });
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
  view = { objects: visibleObjects(state), ...objectLabels(state) };
  const guided = mode === 'guided';
  const canPlace = guided && ready && !solved && !lessonComplete;
  const visibleFrames = state.frames.filter(frame => !frame.library);
  const visibleStatics = state.statics.filter(object => !object.library);
  const frames = visibleFrames.map((frame, index, all) => `<div class="frame${index < all.length - 1 ? ' caller' : ''}"${canPlace ? ` data-drop-target="frame:${escape(frame.name)}"` : ''}><div class="frame-heading"><span class="frame-name"><code>${escape(frame.name)}()</code><span>frame</span></span><small class="frame-status">${index === all.length - 1 ? 'Running' : `Waiting for ${escape(all[index + 1].name)}()`}</small></div><div class="frame-body">${frame.objects.map(object => objectHTML(object, `object:${frame.name}:${object.name}`, visibleFrames.flatMap(owner => owner.aliases), 'stack')).join('') || '<p class="empty-frame">No variables yet.</p>'}</div>${guided ? destination(`frame:${frame.name}`, `${frame.name}() frame`) : ''}</div>`).join('');
  const heap = state.heap.map((object, index) => `<div class="heap-allocation${state.unreachable?.includes(object.id) ? ' unreachable' : ''}"${canPlace ? ` data-drop-target="heap:${index}"` : ''}><div class="allocation-heading"><span>Heap ${object.kind === 'array' ? 'array' : 'value'} ${index + 1}</span>${state.unreachable?.includes(object.id) ? '<small>No pointer stores this address</small>' : ''}</div>${objectHTML(object, `heap:${index}`, [], 'heap')}</div>`).join('');
  const stackIcon = '<svg class="region-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4"/></svg>';
  const heapIcon = '<svg class="region-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="8" width="7" height="7" rx="1"/><rect x="4" y="15" width="7" height="7" rx="1"/></svg>';
  $('memory').classList.toggle('placing', canPlace && chosen !== null);
  $('memory').innerHTML = `<section class="stack-region"${canPlace ? ' data-region-target="stack"' : ''}><div class="region-header"><h3 class="region-title">${stackIcon}<span>Stack</span></h3><small class="region-note">Locals end on return</small></div>${frames || '<div class="empty-region"><strong>No functions on the stack</strong></div>'}${guided ? destination('stack', 'Add a function to the stack') : ''}</section><section class="heap-region"${canPlace ? ' data-region-target="heap"' : ''}><div class="region-header"><h3 class="region-title">${heapIcon}<span>Heap</span></h3><small class="region-note">Stays until freed</small></div>${heap || (guided && ready && !lessonComplete ? '' : '<div class="empty-region"><strong>No heap memory in use</strong></div>')}${guided ? destination('heap', 'Add memory to the heap') : ''}</section>${visibleStatics.length ? `<details class="static-region"><summary>Global variables (${visibleStatics.length})</summary><p>These variables exist for the whole program.</p>${visibleStatics.map(object => objectHTML(object, `static:${object.name}`, [], 'static')).join('')}</details>` : ''}${state.atEnd && state.heap.length ? `<div class="leak-warning">Memory leak: ${state.heap.length} allocation${state.heap.length === 1 ? '' : 's'} remain after the program returned. Ending a frame does not free dynamic storage.</div>` : ''}`;
  renderKey();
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
// A key for the object kinds currently on screen. With fewer than two kinds there is nothing
// to tell apart, so it stays hidden; the last-move outline is a highlight, not a kind.
function renderKey() {
  const cells = $('memory').querySelectorAll('.value-cell');
  const has = selector => [...cells].some(cell => cell.matches(selector));
  const entries = [
    ['.kind-value', 'value', 'Stack value'], ['.kind-heap', 'heap', 'Heap value'], ['.kind-element', 'element', 'Array element'],
    ['.kind-pointer:not(.invalid)', 'pointer', 'Pointer'], ['.has-alias', 'alias', 'Reference (alias)'], ['.invalid', 'dangling', 'Dangling pointer'],
    ['.unknown', 'unknown', '? Uninitialized'], ['.changed', 'changed', 'Changed by last move']
  ].filter(([selector]) => has(selector));
  $('memory-key').hidden = entries.filter(([, kind]) => kind !== 'changed').length < 2;
  $('memory-key').innerHTML = entries.map(([, kind, text]) => `<span><i class="key-${kind}" aria-hidden="true"></i>${text}</span>`).join('');
}
let connectionFrame = null;
function scheduleConnections() {
  if (connectionFrame !== null) return;
  connectionFrame = requestAnimationFrame(() => { connectionFrame = null; drawConnections(); });
}
function fullyVisible(element) {
  const window = element.closest('.memory-window')?.getBoundingClientRect();
  if (!window) return true;
  const box = element.getBoundingClientRect();
  return box.left >= window.left - 1 && box.right <= window.right + 1;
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
  const boxes = new Map([...$('memory').querySelectorAll('.value-cell, .object-name, .object-type, .alias, .array-via, .address-label code, .address-label>span, .address-label small, .frame-name, .frame-heading small, .allocation-heading>span, .allocation-heading small, .array-note, .region-title>span')].map(element => [element, rectangle(element)]).filter(([, box]) => box));
  // Keep arrows out of each frame's left padding, where they would run along frame borders and labels.
  const gutters = [...$('memory').querySelectorAll('.stack-region .frame')].map(frame => {
    const box = frame.getBoundingClientRect(), region = frame.closest('.stack-region').getBoundingClientRect();
    return { left: region.left - bounds.left, right: box.left + parseFloat(getComputedStyle(frame).paddingLeft) - 2 - bounds.left, top: box.top - bounds.top, bottom: box.bottom - bounds.top };
  });
  const pointers = view.objects.filter(object => object.kind === 'pointer' && object.target && object.valid && !object.onePast);
  // Inspecting a pointer (or its target) emphasizes that arrow and quiets the others.
  const focus = pointers.some(object => inspectedId === object.id || inspectedId === object.target);
  for (const object of pointers) {
    const from = $('memory').querySelector(`[data-object="${object.id}"]`), to = $('memory').querySelector(`[data-object="${object.target}"]`);
    const source = boxes.get(from), target = boxes.get(to);
    // A cell partly scrolled out of its array window has no real edge to attach to.
    if (!source || !target || !fullyVisible(from) || !fullyVisible(to)) continue;
    const points = routeConnection({ source, target, obstacles: [...[...boxes].filter(([element]) => element !== from && element !== to).map(([, box]) => box), ...gutters], width: bounds.width, height: bounds.height });
    if (!points) continue;
    const path = connectionPath(points), start = points[0];
    const highlighted = inspectedId === object.id || inspectedId === object.target;
    const state = highlighted ? ' emphasis' : focus ? ' dimmed' : changedObjects.has(object.id) ? ' changed' : '';
    svg.insertAdjacentHTML('beforeend', `<g class="connection${state}"><path class="connection-backing" d="${path}"/><path class="connection-line" data-pointer="${object.id}" data-target-object="${object.target}" data-route="${escape(JSON.stringify(points))}" d="${path}" marker-end="url(#arrow)"/><circle class="connection-start" cx="${start.x}" cy="${start.y}" r="3"/></g>`);
  }
}

function canStepBack() {
  if (mode === 'guided') return ready && (lessonComplete || solved || cursor > 0);
  return !busy && historyIndex > 0;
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
  $('title').textContent = guided ? navName(lesson()) : 'Sandbox';
  $('sandbox-controls').hidden = guided; $('sandbox-summary').hidden = guided; $('move').hidden = !guided || lessonComplete;
  $('completion').hidden = !guided || !lessonComplete;
  $('exit-preview').hidden = !lesson().preview;
  $('code-title').textContent = guided ? lesson().fileName || 'main.cpp' : 'main.cpp';
  $('code-lines').hidden = !guided && editing; $('editor-wrap').hidden = guided || !editing;
  $('edit-code').hidden = guided || editing;
  if (!guided && editing) paintEditor();
  const reviewing = guided && lessonComplete && reviewIndex !== null;
  const viewingHistory = !guided && historyIndex >= 0 && historyIndex < history.length - 1;
  $('code-lines').innerHTML = codeHTML(currentSource(), reviewing ? lesson().steps[reviewIndex].line : guided && ready && !lessonComplete ? currentStep().line : !dirty ? memory?.line : null, guided && solved && !lessonComplete);
  const line = guided && !lessonComplete ? currentStep()?.line : memory?.line;
  $('line-caption').textContent = reviewing ? `After step ${reviewIndex + 1}` : viewingHistory ? `Earlier state · line ${line ?? '—'}` : line ? `Line ${line}` : guided && lessonComplete ? 'Complete' : '';
  $('review').hidden = !reviewing;
  if (reviewing) {
    const steps = lesson().steps;
    $('review').innerHTML = `<p class="review-label">Review a step</p><div class="review-steps">${steps.map((_, index) => `<button class="review-step${index === reviewIndex ? ' active' : ''}" data-review="${index}" aria-pressed="${index === reviewIndex}">${index + 1}</button>`).join('')}</div><p class="review-explanation">Line ${steps[reviewIndex].line}: ${escape(steps[reviewIndex].explanation)}</p>`;
  }
  $('engine-status').hidden = guided;
  $('editor-note').hidden = guided || !dirty;
  $('editor-note').textContent = 'Compile to update memory.';
  $('sync-status').hidden = !guided;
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
      $('instruction').innerHTML = `<span class="prompt-line">Line ${step.line}</span><code class="prompt-code">${highlightLines(text)[0]}</code>${last > first ? `<span class="prompt-part">Part ${cursor - first + 1} of ${last - first + 1}</span>` : ''}`;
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
    $('next-label').textContent = cursor === lesson().steps.length - 1 ? 'Finish exercise' : 'Step forward';
    $('step-back').disabled = !canStepBack();
    $('hint-text').textContent = currentStep()?.hint || '';
    $('interaction-help').textContent = trayHelp();
    $('transfer').textContent = lesson().transfer; $('answer').textContent = lesson().answer;
    $('next-lesson').textContent = lessonIndex === lessons.length - 1 ? 'Review exercises' : 'Next exercise';
  } else {
    const atHead = historyIndex === history.length - 1;
    $('engine-status').textContent = busy ? running ? 'Running' : 'Working' : dirty ? 'Source changed' : !atHead ? `Viewing step ${historyIndex} of ${history.length - 1}` : fatal ? 'Stopped' : memory?.atEnd ? 'Finished' : memory?.blocked ? 'Needs input' : runnable ? 'Paused' : 'Ready to compile';
    $('compile').disabled = busy;
    $('back').disabled = !canStepBack() || dirty;
    $('step').disabled = busy || dirty || !runnable || (atHead && (fatal || memory?.atEnd || memory?.blocked));
    $('run').disabled = !running && (busy || dirty || !runnable || (atHead && (fatal || memory?.atEnd || memory?.blocked)));
    $('run').textContent = running ? 'Stop' : 'Run';
    $('reset-run').disabled = busy || !compiledSource;
    $('run-status').textContent = sandboxMessage;
    $('output').textContent = memory?.output || 'No output yet.';
    $('input-form').hidden = !memory?.blocked || dirty || busy || fatal || !atHead;
    const diagnostics = [...notes, ...(memory?.events || [])];
    if (fatal && sandboxMessage && atHead) diagnostics.push({ kind: 'execution stopped', message: sandboxMessage });
    $('diagnostics').hidden = !diagnostics.length;
    $('diagnostic-list').innerHTML = diagnostics.map(note => `<li>${note.line ? `Line ${note.line}: ` : ''}${escape(note.kind)} — ${escape(note.message)}</li>`).join('');
  }
  renderMemory();
}

async function loadLesson(index = lessonIndex) {
  const token = ++generation;
  lessonIndex = index; mode = 'guided'; ready = false; prepared = null; cursor = 0; solved = false; chosen = null; lessonComplete = false;
  selectedDestination = null; reviewIndex = null; storageRegions = new Map();
  running = false; busy = false; feedback = ''; feedbackKind = ''; memory = emptyMemory(); inspectedId = null; changedObjects.clear(); $('hint-text').hidden = true;
  choiceOrder = shuffledPieces();
  replaceEngine(); renderSelect(); render();
  try {
    const result = await engine.request('lesson', { lesson: lesson() });
    if (token !== generation) return;
    prepared = result; memory = result.initial; ready = true;
    [result.initial, ...result.checkpoints].forEach(state => rememberStorage(storageRegions, state));
    render();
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
  const label = destinationLabel(target);
  selectedDestination = { selector, target: targetName(target), label };
  updateSelection();
  announce(`${label} selected. Choose a piece to place here.`);
}
function destinationLabel(target) {
  if (!target) return 'That destination';
  return target.matches('.frame') ? `${target.querySelector('.frame-name code').textContent} frame`
    : target.matches('.heap-allocation') ? target.querySelector('.allocation-heading>span').textContent
    : target.matches('.drop-zone') ? target.querySelector('strong').textContent
    : target.dataset.label || 'Array';
}
function resetSelection() {
  chosen = null; selectedDestination = null; inspectedId = null;
  clearDropHover(); renderInspection(); updateSelection();
}
function cancelSelection() {
  resetSelection(); announce('Selection canceled.');
}
// Specific feedback for a wrong destination. It explains what the chosen
// destination means; it never names the expected destination.
function destinationMessage(target, label) {
  const step = currentStep();
  const authored = step.targetErrors?.[target] ?? step.targetError;
  if (authored) return authored;
  const piece = describePiece(label);
  const element = document.querySelector(`#memory [data-target="${CSS.escape(target)}"], #memory [data-drop-target="${CSS.escape(target)}"]`);
  const where = destinationLabel(element);
  if (target === 'stack') return `New function adds a stack frame for a function call. “${label}” does not call a function.`;
  if (target === 'heap') return `New heap object is only for memory created with new. “${label}” does not allocate memory.`;
  if (target.startsWith('frame:')) {
    const name = target.slice(6);
    if (/stack$/.test(label)) return `This action does not apply to ${name}(). Check which function the highlighted line returns from or keeps running.`;
    return `Dropping on ${name}() creates a new local variable there. Check whether “${label}” declares a variable in that function or changes an object that already exists.`;
  }
  if (target.startsWith('heap:')) {
    if (/^delete/.test(label)) return `${where} is not the allocation that ${piece.subject} stores the address of. Compare the pointer’s stored address with each allocation’s location.`;
    return `“${label}” does not change ${where}. Compare the highlighted line with what each pointer stores.`;
  }
  const objectName = element?.dataset.label || where;
  if (piece.subject?.startsWith('*') && objectName === piece.subject.slice(1)) return `Writing through ${piece.subject} changes the object ${objectName} points to, not the address stored in ${objectName}.`;
  if (piece.visual === 'pointer' || piece.visual === 'null') return `“${label}” changes the pointer ${piece.subject}. ${objectName} is a different object.`;
  if (/^delete/.test(label)) return `delete frees heap memory. ${objectName} is not a heap allocation that delete can free.`;
  return `“${label}” changes ${piece.subject}, not ${objectName}. Compare the highlighted line with that object’s name.`;
}
function choiceMessage(index) {
  const step = currentStep(), label = step.choices[index];
  const authored = step.errors?.[index] ?? step.errors?.[label];
  return authored || `“${label}” does not match line ${step.line}. Compare its effect with the highlighted code.`;
}
function place(target) {
  const step = currentStep(), choice = chosen;
  const result = validateMove({ mode, ready, solved, choice, target, step });
  if (result.accepted || result.reason === 'action' || result.reason === 'destination') {
    // Recorded after local feedback is decided; the request never delays the UI.
    if (!lesson().preview) queueMicrotask(() => api.recordMove({ lessonId: lesson().id, levelVersion: lesson().version ?? catalog.version, stepIndex: cursor, choice: step.choices[choice], target }));
  }
  if (!result.accepted) {
    if (result.reason === 'locked') return;
    feedback = result.reason === 'selection' ? 'Select or drag a piece first.' : result.reason === 'action' ? choiceMessage(choice) : destinationMessage(target, step.choices[choice]);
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
    lessonComplete = true; if (!lesson().preview) { completed.add(lesson().id); saveStorage(completedKey, [...completed]); }
    const live = prepared.checkpoints.findLastIndex(state => state.frames.some(frame => !frame.library));
    reviewIndex = live < 0 ? prepared.checkpoints.length - 1 : live;
    memory = prepared.checkpoints[reviewIndex]; changedObjects.clear();
    renderSelect(); render(); $('next-lesson').focus({ preventScroll: true }); return;
  }
  cursor++; solved = false; chosen = null; selectedDestination = null; feedback = ''; feedbackKind = ''; choiceOrder = shuffledPieces();
  changedObjects.clear();
  $('hint-text').hidden = true; render(); document.querySelector('[data-choice]')?.focus({ preventScroll: true });
}
// Undo the most recent move: show the memory and line from before it. Checkpoints
// were prepared by the worker up front, so no engine request is involved.
function stepBack() {
  if (mode === 'sandbox') { sandboxBack(); return; }
  if (!canStepBack()) return;
  if (lessonComplete) { lessonComplete = false; reviewIndex = null; cursor = lesson().steps.length - 1; }
  else if (!solved) cursor--;
  solved = false; chosen = null; selectedDestination = null; feedback = ''; feedbackKind = ''; inspectedId = null;
  memory = cursor ? prepared.checkpoints[cursor - 1] : prepared.initial; changedObjects.clear();
  choiceOrder = shuffledPieces(); $('hint-text').hidden = true;
  render();
  announce(`Stepped back to step ${cursor + 1}, line ${currentStep().line}. Memory shows the state before this move.`);
}

function enterSandbox(useLesson = false) {
  chosen = null; selectedDestination = null;
  ++generation; running = false; busy = false;
  if (mode === 'guided' && (useLesson || sandboxSource === lessons[0].source)) sandboxSource = lesson().source;
  mode = 'sandbox'; memory = emptyMemory(); runnable = false; fatal = false; dirty = true; editing = true; notes = [];
  changedObjects.clear(); history = []; historyIndex = -1; storageRegions = new Map();
  sandboxMessage = 'Edit this example, then compile it to explore its memory.'; compiledSource = '';
  $('editor').value = sandboxSource;
  replaceEngine(); renderSelect(); render();
}
function recordSandboxState(state) {
  history.push(state);
  // Bounded history; older states are dropped first.
  if (history.length > 400) history.shift();
  historyIndex = history.length - 1;
  rememberStorage(storageRegions, state);
}
async function compileSandbox(source = $('editor').value) {
  const token = ++generation;
  running = false; busy = true; runnable = false; fatal = false; notes = []; memory = emptyMemory();
  changedObjects.clear(); history = []; historyIndex = -1; storageRegions = new Map();
  sandboxSource = source; $('editor').value = source; sandboxMessage = 'Compiling your C++ program…';
  replaceEngine(); render();
  try {
    const result = await engine.request('compile', { source });
    if (token !== generation) return;
    notes = result.notes; runnable = result.runnable; memory = result.state || emptyMemory();
    if (result.state) recordSandboxState(result.state);
    compiledSource = result.runnable ? source : ''; dirty = !result.runnable; editing = !result.runnable;
    sandboxMessage = result.runnable ? 'Compiled. Step through execution or run to the end.' : 'Compilation failed. Fix the listed diagnostics, then compile again.';
    if (!result.runnable) $('diagnostics').open = true;
  } catch (error) {
    if (token !== generation || error.message === 'Canceled') return;
    fatal = true; sandboxMessage = error.message; dirty = true; editing = true;
  } finally { if (token === generation) { busy = false; render(); } }
}
function sandboxStatus() {
  return memory.atEnd ? memory.heap.length ? 'Program finished with live heap allocations. Review the leak below.' : 'Program finished. All dynamic allocations have been freed.' : memory.blocked ? 'The program is waiting for input. Enter a value below.' : `Paused after ${memory.steps} engine operations${memory.line ? ` · next line ${memory.line}` : ''}.`;
}
async function execute(command, payload = {}) {
  const token = generation;
  busy = true; render();
  try {
    const result = await engine.request(command, payload);
    // A reply for an older compile, edit, or reset is discarded.
    if (token !== generation) return false;
    updateMemory(result.state); recordSandboxState(result.state);
    if (memory.events.some(event => ['undefined_behavior', 'crash', 'assertion_failure'].includes(event.kind))) {
      fatal = true; running = false; sandboxMessage = 'Execution stopped: Lobster reported invalid behavior. Edit the code, then compile again.'; $('diagnostics').open = true;
    } else sandboxMessage = sandboxStatus();
    return !memory.atEnd && !memory.blocked && !fatal;
  } catch (error) {
    if (token !== generation || error.message === 'Canceled') return false;
    if (error.state) { memory = error.state; recordSandboxState(error.state); }
    fatal = true; running = false; sandboxMessage = error.message; $('diagnostics').open = true; return false;
  } finally { if (token === generation) { busy = false; render(); } }
}
// Sandbox history navigation shows stored snapshots; the worker is never rewound.
function showHistory(index) {
  historyIndex = index; updateMemory(history[index]);
  sandboxMessage = index < history.length - 1 ? `Viewing an earlier state (${index} of ${history.length - 1}). Step moves forward again; Run continues from the latest state.` : fatal ? sandboxMessage : sandboxStatus();
  render();
}
function sandboxBack() {
  if (!canStepBack() || dirty) return;
  showHistory(historyIndex - 1);
  announce(`Showing earlier state ${historyIndex} of ${history.length - 1}${memory.line ? `, next line ${memory.line}` : ''}.`);
}
function sandboxStep() {
  if (busy || dirty || !runnable) return;
  if (historyIndex < history.length - 1) { showHistory(historyIndex + 1); return; }
  if (!fatal) execute('step');
}
async function runProgram() {
  if (running) { running = false; sandboxMessage = 'Stopping at the next execution boundary…'; render(); return; }
  if (busy || dirty || !runnable) return;
  if (historyIndex < history.length - 1) showHistory(history.length - 1);
  if (fatal) return;
  running = true; const token = generation;
  while (running && token === generation) {
    const keepGoing = await execute('run');
    if (!keepGoing || token !== generation) break;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (token === generation) { running = false; render(); }
}

// Editor overlay: a highlighted <pre> sits behind a transparent-text textarea.
function paintEditor() {
  $('editor-highlight').innerHTML = `${highlightLines($('editor').value).join('\n')}\n`;
  syncEditorScroll();
}
function syncEditorScroll() {
  $('editor-highlight').scrollTop = $('editor').scrollTop;
  $('editor-highlight').scrollLeft = $('editor').scrollLeft;
}

$('choices').addEventListener('click', event => { const button = event.target.closest('[data-choice]'); if (button) selectChoice(Number(button.dataset.choice)); });
$('choices').addEventListener('dragstart', event => {
  const button = event.target.closest('[data-choice]');
  if (!button || solved || !ready) { event.preventDefault(); return; }
  chosen = null; selectedDestination = null; selectChoice(Number(button.dataset.choice));
  event.dataTransfer.setData('text/plain', `${lesson().id}:${cursor}:${chosen}`); event.dataTransfer.effectAllowed = 'move';
});
function placementTarget(element) {
  const frame = element.closest('.frame[data-drop-target]');
  const label = chosen === null ? '' : currentStep().choices[chosen];
  const piece = describePiece(label);
  // Route by the selected piece's meaning and visible objects, never the answer.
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
  return target?.matches('.object') ? target.querySelector(':scope > .value-cell, :scope > .array-header > .value-cell') : target;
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
document.addEventListener('focusin', () => {
  proximityPoint = null;
  refreshProximity();
});
window.addEventListener('blur', clearProximity);
document.addEventListener('dragover', event => { if (!$('memory').contains(event.target)) clearDropHover(); });
document.addEventListener('keydown', event => {
  if ($('game-view').hidden || document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape' && mode === 'guided' && (chosen !== null || selectedDestination)) { cancelSelection(); return; }
  // Ctrl/Cmd+Z steps back, except inside text fields where it keeps its usual meaning.
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z'
    && !event.target.closest?.('input, textarea, select, [contenteditable="true"]')) {
    event.preventDefault(); stepBack();
  }
});
$('next').addEventListener('click', continueLesson);
$('step-back').addEventListener('click', stepBack);
$('back').addEventListener('click', sandboxBack);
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
$('step').addEventListener('click', sandboxStep);
$('run').addEventListener('click', runProgram);
$('reset-run').addEventListener('click', () => compileSandbox(compiledSource));
$('edit-code').addEventListener('click', () => { editing = true; render(); $('editor').focus(); });
$('editor').addEventListener('input', () => {
  sandboxSource = $('editor').value; dirty = true; running = false;
  ++generation; engine?.destroy(); busy = false; sandboxMessage = 'Source changed — compile to update this memory map.'; render();
});
$('editor').addEventListener('scroll', syncEditorScroll);
$('input-form').addEventListener('submit', event => { event.preventDefault(); if (!busy && memory?.blocked && !dirty && historyIndex === history.length - 1) { execute('input', { text: $('stdin').value }); $('stdin').value = ''; } });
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
const levelStore = api.online ? createRemoteLevelStore(api) : createLocalLevelStore();
let gameEntered = false;
// Replaces what instructors have published; the current lesson stays selected by ID.
async function refreshPublishedLevels() {
  const selected = lesson()?.id;
  let published = [];
  try { published = await levelStore.playable(); } catch { /* Built-in lessons still work. */ }
  lessons.splice(catalog.lessons.length, lessons.length, ...published, ...lessons.filter(item => item.preview));
  const index = lessons.findIndex(item => item.id === selected);
  if (index >= 0) lessonIndex = index;
  else if (gameEntered) { loadLesson(0); return; }
  else lessonIndex = 0;
  renderSelect();
}
function clearPreview() {
  const index = lessons.findIndex(item => item.preview);
  if (index >= 0) lessons.splice(index, 1);
  if (lessonIndex >= lessons.length) lessonIndex = 0;
}
let shell = null;
const author = startAuthor({
  store: levelStore,
  onExit: () => shell.go('home'),
  onPublished: refreshPublishedLevels,
  // The instructor plays the real game, with nothing recorded against the level.
  onPlay: draft => {
    clearPreview();
    lessons.push(draft); lessonIndex = lessons.length - 1;
    if (gameEntered) loadLesson(lessonIndex);
    shell.go('memory-mapper');
  }
});
$('exit-preview').addEventListener('click', () => {
  clearPreview();
  loadLesson(0);
  shell.go('author');
});
// Server progress for each online game loads on sign-in, so the home cards are right before a game opens.
const treasure = createTreasureGame({ memoryPrefix: PROGRESS_KEY, onProgress: () => shell?.refreshHome() });
// Memory Leak Fix-It: one client records checks and reaches the instructor routes for its levels.
const leakClient = createGameClient({ gameId: 'memory-leaks', onStatus: showLeakSync });
const leakStore = createLeakLevelStore(leakClient, globalThis.localStorage, new Set(leakContent.exercises.map(exercise => exercise.levelId)));
const leaks = createLeakGame({ memoryPrefix: PROGRESS_KEY, client: leakClient, store: leakStore, onExitPreview: () => { leaks.clearPreview(); shell.go('author'); }, onProgress: () => shell?.refreshHome() });
const leakAuthor = startLeakAuthor({
  store: leakStore,
  onPublished: () => leaks.refreshLevels(),
  onPlay: level => { leaks.preview(level); shell.go('memory-leaks'); }
});
shell = startShell({
  // One entry per active game in games.js.
  gameHandlers: {
    'memory-map': {
      enter: () => { gameEntered = true; loadLesson(lessonIndex); api.loadProgress(); },
      // Signed-in accounts also load their saved server progress; guests have no token and stay local.
      sessionChanged: key => { loadCompleted(key); remoteProgress.clear(); api.loadProgress(); },
      progress: () => ({ done: doneCount(), total: counted().length })
    },
    'treasure-map': treasure,
    'memory-leaks': leaks
  },
  onEnterAuthor: () => { author.enter(); leakAuthor.enter(); },
  onSession: session => { api.setToken(session?.token); treasure.setToken(session?.token); leaks.setToken(session?.token); }
});
refreshPublishedLevels();
