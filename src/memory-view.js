// Presentation helpers consume snapshots without performing program reads.

// One address format everywhere: lowercase hex like `cout << pointer`, no padding.
// Simulated pointers are 8 bytes, so a negative raw value (invalid arithmetic)
// is shown as its 64-bit two's-complement bit pattern rather than "0x-7d0".
export function formatAddress(address) {
  if (typeof address !== 'number' || !Number.isInteger(address)) return '—';
  const bits = address < 0 ? BigInt.asUintN(64, BigInt(address)) : BigInt(address);
  return `0x${bits.toString(16)}`;
}

// Byte offsets inside an object, written in the same base as the addresses they extend.
export const formatOffset = bytes => `0x${Math.max(0, bytes).toString(16)}`;

// Engine type strings contain spaces ("int *", "int [3]"); show declaration spelling.
export const formatType = type => String(type ?? '').replace(/\s+(?=[*&[])/g, '');

export function flattenObjects(objects = []) {
  return objects.flatMap(object => [object, ...flattenObjects(object.children)]);
}

export function visibleObjects(state) {
  return flattenObjects([
    ...(state?.frames || []).filter(frame => !frame.library).flatMap(frame => frame.objects),
    ...(state?.heap || []),
    ...(state?.statics || []).filter(object => !object.library)
  ]);
}

export function storageRange(object) {
  return { start: object.address, end: object.address + object.size - 1, size: object.size };
}

export function pointerDetails(object, objects) {
  const target = object.initialized && object.valid && !object.onePast
    ? objects.find(candidate => candidate.id === object.target) : null;
  return {
    storedAddress: object.initialized ? object.value : null,
    target,
    peers: target ? objects.filter(candidate => candidate.id !== object.id && candidate.kind === 'pointer'
      && candidate.initialized && candidate.valid && candidate.target === target.id) : [],
    state: !object.initialized ? 'uninitialized' : object.value === 0 ? 'null'
      : !object.valid ? 'dangling or invalid' : object.onePast ? 'one past end' : target ? 'live' : 'outside displayed memory'
  };
}

const unnamed = name => !name || name === 'allocated object';

/**
 * Display labels for visible objects. Elements of a named array become `a[1]`.
 * A heap object has no name of its own. `via` records a live pointer that stores
 * its address; a heap array's elements borrow that name (`scores[1]`, as the
 * source code writes it). Without one, elements keep the bare index `[1]`.
 */
export function objectLabels(state) {
  const objects = visibleObjects(state);
  const labels = new Map(), via = new Map();
  const pointerTo = array => objects.find(object => object.kind === 'pointer' && object.initialized && object.valid
    && !object.onePast && object.value === array.address && /^[A-Za-z_]\w*$/.test(object.name));
  const visit = (object, label) => {
    labels.set(object.id, label);
    object.children.forEach((child, index) => {
      if (object.kind === 'array') visit(child, label ? `${label}[${index}]` : `[${index}]`);
      else visit(child, label && !unnamed(child.name) ? `${label}.${child.name}` : child.name);
    });
  };
  const roots = [
    ...(state?.frames || []).filter(frame => !frame.library).flatMap(frame => frame.objects),
    ...(state?.heap || []),
    ...(state?.statics || []).filter(object => !object.library)
  ];
  for (const root of roots) {
    let label = unnamed(root.name) ? '' : root.name;
    if (!label) {
      const pointer = pointerTo(root);
      if (pointer) { via.set(root.id, pointer.name); if (root.kind === 'array') label = pointer.name; }
    }
    visit(root, label);
  }
  return { labels, via };
}

/** Textual value for a tile: `?` for uninitialized, hex for pointers. */
export function valueText(object) {
  if (!object) return '';
  if (object.initialized === false && !object.children?.length) return '?';
  if (object.kind === 'pointer') return object.value === 0 ? 'nullptr' : formatAddress(object.value);
  if (object.kind === 'array') return `${object.count} elements`;
  return object.display ?? `${object.children.length} members`;
}

/** Remember which region each address belonged to, so a dangling pointer can say why. */
export function rememberStorage(regions, state) {
  for (const object of flattenObjects(state?.heap || [])) regions.set(object.address, 'heap');
  for (const frame of state?.frames || []) for (const object of flattenObjects(frame.objects)) {
    if (!regions.has(object.address) || regions.get(object.address) !== 'heap') regions.set(object.address, 'stack');
  }
  return regions;
}

/**
 * Compact description of what a pointer refers to, for its memory card.
 * `state` is one of: uninitialized, null, live, dangling, one-past, outside.
 */
export function pointerSummary(pointer, objects, labels, regions = new Map()) {
  const details = pointerDetails(pointer, objects);
  if (details.state === 'uninitialized') return { state: 'uninitialized', text: 'uninitialized' };
  if (details.state === 'null') return { state: 'null', text: '→ nullptr' };
  if (details.state === 'one past end') return { state: 'one-past', text: '→ one past end' };
  if (details.state === 'dangling or invalid') {
    const region = regions.get(pointer.value);
    return { state: 'dangling', text: region === 'heap' ? 'dangling: freed' : region === 'stack' ? 'dangling: out of scope' : 'dangling: invalid' };
  }
  if (!details.target) return { state: 'outside', text: '→ outside shown memory' };
  const target = details.target;
  const label = labels?.get(target.id);
  const value = target.children?.length ? '' : ` (${valueText(target)})`;
  const isHeapRoot = unnamed(target.name);
  const name = isHeapRoot ? `heap ${formatType(target.type)}` : label || target.name;
  return { state: 'live', text: `→ ${name}${value}`, target };
}
