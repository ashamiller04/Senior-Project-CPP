// Read-only memory diagram for Memory Leak Fix-It. Same snapshot helpers, classes, and
// arrow routing as Memory Mapper's diagram (app.js), without its drag-and-drop targets.
import { formatAddress as hex, formatType, visibleObjects, objectLabels, valueText, rememberStorage, pointerSummary } from './memory-view.js';
import { routeConnection, connectionPath } from './connection-layout.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
const stackIcon = '<svg class="region-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4"/></svg>';
const heapIcon = '<svg class="region-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="8" width="7" height="7" rx="1"/><rect x="4" y="15" width="7" height="7" rx="1"/></svg>';

function kindOf(object, region, inArray) {
  if (object.kind === 'pointer') return 'pointer';
  if (object.kind === 'array') return 'array';
  if (inArray) return 'element';
  return region === 'heap' ? 'heap' : 'value';
}

function objectHTML(view, object, region, inArray = false) {
  const label = view.labels.get(object.id) || (object.name === 'allocated object' ? '' : object.name);
  const unknown = object.initialized === false && !object.children.length;
  const type = formatType(object.type);
  const summary = object.kind === 'pointer' && !unknown ? pointerSummary(object, view.objects, view.labels, view.regions) : null;
  const classes = ['value-cell', `kind-${kindOf(object, region, inArray)}`, object.kind === 'pointer' && 'pointer-value', object.kind === 'array' && 'array-parent',
    unknown && 'unknown', object.initialized && !object.valid && 'invalid', summary && `pointer-${summary.state}`].filter(Boolean).join(' ');
  const shownName = view.via.has(object.id) ? `heap ${type}` : label || 'unnamed';
  const via = view.via.get(object.id);
  if (object.kind === 'array' && object.children.length) {
    const longest = Math.max(...object.children.map(child => (view.labels.get(child.id) || child.name).length), 4);
    const cells = object.children.map(child => `<div class="array-element">${objectHTML(view, child, region, true)}</div>`).join('');
    const note = `<p class="array-note">${object.size} contiguous bytes (${object.count} × ${object.children[0].size} B): <code>${hex(object.address)}</code>–<code>${hex(object.address + object.size - 1)}</code></p>`;
    return `<div class="object array-object"><div class="object-header array-header"><span class="${classes}" data-object="${object.id}">${escape(type)}</span>${label && !via ? `<span class="object-name">${escape(label)}</span>` : ''}${via ? `<span class="array-via">reached through <code>${escape(via)}</code></span>` : ''}${note}</div><div class="memory-window"><div class="array-grid" style="--label-ch:${longest}">${cells}</div></div></div>`;
  }
  const value = summary
    ? `<span class="pointer-store-label">stores</span><code class="pointer-number">${hex(object.value)}</code><span class="pointer-target-label">${escape(summary.text)}</span>`
    : escape(valueText(object));
  const ariaValue = unknown ? 'uninitialized' : summary ? `stores ${hex(object.value)}, ${summary.text.replace('→', 'points to')}` : valueText(object);
  const nameHTML = label ? `<span class="object-name">${escape(label)}</span>` : via ? `<span class="array-via">reached through <code>${escape(via)}</code></span>` : '<span class="object-name unnamed">unnamed</span>';
  const header = inArray ? `<div class="object-header">${nameHTML}</div>` : `<div class="object-header"><span class="object-type">${escape(type)}</span>${nameHTML}</div>`;
  const children = object.children.length ? `<div class="nested">${object.children.map(child => objectHTML(view, child, region)).join('')}</div>` : '';
  return `<div class="object">${header}<span class="${classes}" data-object="${object.id}" role="img" aria-label="${escape(shownName)}: ${escape(ariaValue)}, ${object.size} bytes at ${hex(object.address)}"${inArray ? ` data-size="${object.size} B"` : ''}>${value}</span><span class="address-label"><span>At</span><code>${hex(object.address)}</code><small>${object.size} B</small></span>${children}</div>`;
}

/**
 * HTML for a snapshot. `leaked` holds IDs of heap objects still allocated after main returned;
 * `heapAddresses` are addresses the run allocated, so a pointer to a freed one reads "dangling: freed".
 */
export function leakMemoryHTML(state, leaked = new Set(), heapAddresses = []) {
  if (!state) {
    return `<section class="stack-region"><div class="region-header"><h3 class="region-title">${stackIcon}<span>Stack</span></h3></div><div class="empty-region"><strong>Not run yet</strong></div></section><section class="heap-region"><div class="region-header"><h3 class="region-title">${heapIcon}<span>Heap</span></h3></div><div class="empty-region"><strong>Not run yet</strong></div></section>`;
  }
  const view = { objects: visibleObjects(state), ...objectLabels(state), regions: rememberStorage(new Map(heapAddresses.map(address => [address, 'heap'])), state) };
  const frames = state.frames.filter(frame => !frame.library);
  const stack = frames.map((frame, index) => `<div class="frame${index < frames.length - 1 ? ' caller' : ''}"><div class="frame-heading"><span class="frame-name"><code>${escape(frame.name)}()</code><span>frame</span></span><small class="frame-status">${index === frames.length - 1 ? 'Running' : `Waiting for ${escape(frames[index + 1].name)}()`}</small></div><div class="frame-body">${frame.objects.map(object => objectHTML(view, object, 'stack')).join('') || '<p class="empty-frame">No variables.</p>'}</div></div>`).join('');
  const heap = state.heap.map((object, index) => {
    const lost = leaked.has(object.id);
    return `<div class="heap-allocation${lost ? ' leaked' : ''}"><div class="allocation-heading"><span>Heap ${object.kind === 'array' ? 'array' : 'value'} ${index + 1}</span>${lost ? '<small class="leak-label">Leaked</small>' : ''}</div>${objectHTML(view, object, 'heap')}</div>`;
  }).join('');
  return `<section class="stack-region"><div class="region-header"><h3 class="region-title">${stackIcon}<span>Stack</span></h3></div>${stack || '<div class="empty-region"><strong>No functions on the stack</strong></div>'}</section><section class="heap-region"><div class="region-header"><h3 class="region-title">${heapIcon}<span>Heap</span></h3></div>${heap || '<div class="empty-region"><strong>No heap memory in use</strong></div>'}</section>`;
}

/** Pointer arrows, routed around labels like Memory Mapper's. */
export function drawLeakConnections(canvas, memory, svg, state) {
  svg.innerHTML = '<defs><marker id="leaks-arrow" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8" fill="context-stroke"/></marker></defs>';
  if (!state) return;
  const bounds = canvas.getBoundingClientRect();
  const rectangle = element => {
    const box = element.getBoundingClientRect();
    return box.width && box.height ? { left: box.left - bounds.left, right: box.right - bounds.left, top: box.top - bounds.top, bottom: box.bottom - bounds.top } : null;
  };
  const boxes = new Map([...memory.querySelectorAll('.value-cell, .object-name, .object-type, .array-via, .address-label code, .address-label>span, .address-label small, .frame-name, .frame-heading small, .allocation-heading>span, .allocation-heading small, .array-note, .region-title>span')]
    .map(element => [element, rectangle(element)]).filter(([, box]) => box));
  for (const object of visibleObjects(state).filter(item => item.kind === 'pointer' && item.target && item.valid && !item.onePast)) {
    const from = memory.querySelector(`[data-object="${object.id}"]`), to = memory.querySelector(`[data-object="${object.target}"]`);
    const source = boxes.get(from), target = boxes.get(to);
    if (!source || !target) continue;
    const points = routeConnection({ source, target, obstacles: [...boxes].filter(([element]) => element !== from && element !== to).map(([, box]) => box), width: bounds.width, height: bounds.height });
    if (!points) continue;
    const path = connectionPath(points), start = points[0];
    svg.insertAdjacentHTML('beforeend', `<g class="connection"><path class="connection-backing" d="${path}"/><path class="connection-line" d="${path}" marker-end="url(#leaks-arrow)"/><circle class="connection-start" cx="${start.x}" cy="${start.y}" r="3"/></g>`);
  }
}
