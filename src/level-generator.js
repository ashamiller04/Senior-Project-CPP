// Turns a C++ program into a guided level. The real simulator is the only source of
// facts: each move is read from the difference between engine snapshots, so cards,
// destinations, and checkpoints cannot disagree with what the program does.
import { compile, advance, snapshot, prepareLesson, LIMITS } from './engine.js';
import { formatAddress, formatType, flattenObjects } from './memory-view.js';
import { message, TARGET_ERRORS } from './feedback.js';

export const MAX_STEPS = 64; // The backend grader's limit for one level.
const REPEAT_LIMIT = 3; // A loop body shows this many iterations by default.
const ENGINE = 'lobster-vis@1.0.34';

const liveFrames = state => state.frames.filter(frame => !frame.library);
const staticsOf = state => state.statics.filter(object => !object.library);
const unnamedHeap = object => object.name === 'allocated object';
const isLeaf = object => object.kind === 'pointer' || object.kind === 'value';
const pointerLabel = value => formatAddress(value);
const shown = object => object.kind === 'pointer' ? (object.value === 0 ? 'nullptr' : pointerLabel(object.value)) : object.display;

function locate(state) {
  const located = new Map();
  const add = (root, region, frameIndex) => {
    const walk = (object, parent, label) => {
      located.set(object.id, { object, root, parent, region, frameIndex, label });
      object.children.forEach((child, index) => walk(child, object, object.kind === 'array' ? `${label}[${index}]` : label ? `${label}.${child.name}` : child.name));
    };
    // A heap object has no name of its own, so its parts are named from themselves.
    walk(root, null, unnamedHeap(root) ? '' : root.name);
  };
  liveFrames(state).forEach((frame, index) => frame.objects.forEach(object => add(object, 'stack', index)));
  state.heap.forEach(object => add(object, 'heap', null));
  staticsOf(state).forEach(object => add(object, 'static', null));
  return located;
}

/** Destination ID for an object in the state the student is looking at; null if it is not there. */
function objectTarget(state, id) {
  const pathTo = (object, prefix) => {
    if (object.id === id) return prefix;
    for (const [index, child] of object.children.entries()) {
      const found = pathTo(child, `${prefix}:${index}`);
      if (found) return found;
    }
    return null;
  };
  for (const frame of liveFrames(state)) for (const root of frame.objects) {
    const found = pathTo(root, `object:${frame.name}:${root.name}`);
    if (found) return found;
  }
  for (const [index, root] of state.heap.entries()) {
    const found = pathTo(root, `heap:${index}`);
    if (found) return found;
  }
  for (const root of staticsOf(state)) {
    const found = pathTo(root, `static:${root.name}`);
    if (found) return found;
  }
  return null;
}

function resolveTarget(state, target) {
  if (target.region) return target.region;
  if (target.frame) return liveFrames(state).some(frame => frame.name === target.frame) ? `frame:${target.frame}` : null;
  return objectTarget(state, target.object);
}

// Two pointers can store one address. Prefer the one the line itself uses, then the running frame.
const firstPointerTo = (state, address, text = '') => {
  const frames = liveFrames(state);
  const pointers = [...frames.keys()].reverse().flatMap(index => flattenObjects(frames[index].objects))
    .filter(object => object.kind === 'pointer' && object.initialized && object.value === address && /^\w+$/.test(object.name));
  return pointers.find(pointer => new RegExp(`\\b${pointer.name}\\b`).test(text)) || pointers[0] || null;
};

/** The name a student reads in the source: scores[1] through a pointer, *p for a heap value. */
function writeName(state, entry, text) {
  const { object, root, parent, region, label } = entry;
  if (region !== 'heap') return label;
  if (object === root) { const pointer = firstPointerTo(state, root.address, text); return pointer ? `*${pointer.name}` : `heap ${formatType(root.type)}`; }
  if (parent === root && root.kind === 'array') {
    const pointer = firstPointerTo(state, root.address, text);
    return `${pointer ? pointer.name : ''}[${root.children.indexOf(object)}]`;
  }
  return object.name;
}

/** `p → x at 0x2710`, `p → heap int (5) at 0x1869c`, `p → temps[1] at 0x2714`. */
function pointerCard(state, name, pointer) {
  if (!pointer.initialized) return null;
  if (pointer.value === 0) return `${name} = nullptr`;
  const address = pointerLabel(pointer.value);
  if (pointer.onePast) return `${name} → one past end at ${address}`;
  const target = pointer.target ? locate(state).get(pointer.target) : null;
  if (!target) return `${name} → ${pointer.valid ? 'memory' : 'freed memory'} at ${address}`;
  if (target.region !== 'heap') return `${name} → ${target.label} at ${address}`;
  if (target.object === target.root) {
    const value = target.object.children.length ? '' : ` (${shown(target.object)})`;
    return `${name} → heap ${formatType(target.object.type)}${value} at ${address}`;
  }
  const index = target.root.children.indexOf(target.object);
  return target.root.kind === 'array' ? `${name} → [${index}] at ${address}` : `${name} → ${target.object.name} at ${address}`;
}

const valueOfAlias = (state, alias) => locate(state).get(alias.target)?.object;
function argumentText(state, frame, parameter) {
  const object = frame.objects.find(item => item.name === parameter);
  if (object) return object.kind === 'array' ? object.name : shown(object);
  const alias = frame.aliases.find(item => item.name === parameter);
  const target = alias && valueOfAlias(state, alias);
  return target ? (target.children.length ? target.name : shown(target)) : '?';
}

function nearbyValues(value) {
  if (/^-?\d+$/.test(value)) { const number = Number(value); return [number + 1, number - 1, 0, number * 2].map(String); }
  if (/^-?\d*\.\d+$/.test(value)) { const number = Number(value); return [number + 1, number - 1, 0].map(String); }
  if (/^'.'$/.test(value)) return [`'${String.fromCharCode(value.charCodeAt(1) + 1)}'`, "'a'", "'0'"];
  return [];
}
// Values the student could plausibly confuse: literals on this line, then values in memory.
function plausibleValues(source, line, state, correct) {
  const literals = (source.split('\n')[line - 1] || '').match(/-?\b\d+(?:\.\d+)?\b/g) || [];
  const memory = flattenObjects([...liveFrames(state).flatMap(frame => frame.objects), ...state.heap]).filter(object => object.kind === 'value' && object.initialized).map(object => object.display);
  // A card must be a value this type could hold: 1.5 is not a believable int.
  const integer = /^-?\d+$/, number = /^-?\d*\.?\d+$/;
  const fits = text => integer.test(correct) ? integer.test(text) : number.test(correct) ? number.test(text) : !number.test(text);
  return [...literals, ...memory, ...nearbyValues(correct)].filter(text => text !== correct && fits(text));
}

/** Other real pointers and objects give distractors real addresses, never invented ones. */
function otherObjects(state, excludeId) {
  return [...locate(state).values()].filter(({ object, label }) => object.id !== excludeId && object.kind !== 'array' && !unnamedHeap(object) && label && !object.children.length);
}

function pick(candidates, correct, count = 3) {
  const seen = new Set([correct]), chosen = [];
  for (const candidate of candidates) {
    if (!candidate?.label || seen.has(candidate.label)) continue;
    seen.add(candidate.label); chosen.push(candidate);
    if (chosen.length === count) break;
  }
  return chosen;
}

// One builder per move kind: correct card, distractors with misconception codes, hint, explanation.
const builders = {
  call(move, { state, before, source, functions }) {
    const frames = liveFrames(state), frame = frames.at(-1), caller = frames.at(-2)?.name;
    const args = frame.params.map(parameter => argumentText(state, frame, parameter));
    const card = `${frame.name}(${args.join(', ')})`;
    const candidates = [];
    args.forEach((argument, index) => {
      const alternates = /^0x/.test(argument)
        ? otherObjects(before).map(({ object }) => pointerLabel(object.address)).filter(address => address !== argument)
        : plausibleValues(source, move.line, before, argument);
      for (const alternate of alternates.slice(0, 2)) candidates.push({ label: `${frame.name}(${args.map((value, position) => position === index ? alternate : value).join(', ')})`, code: 'wrongArgument' });
    });
    if (args.length > 1 && args[0] !== args[1]) candidates.push({ label: `${frame.name}(${[args[1], args[0], ...args.slice(2)].join(', ')})`, code: 'wrongArgument' });
    for (const other of functions.filter(name => name !== frame.name && name !== 'main')) candidates.push({ label: `${other}(${args.join(', ')})`, code: 'wrongFunction', facts: { other } });
    if (caller) candidates.push({ label: `Remove ${caller}() from stack`, code: 'callerStays', facts: { caller } });
    return { card, candidates, hint: args.length ? `The cards show what is actually passed. Read each argument from memory as it is before ${frame.name}() starts.` : `${frame.name}() takes no arguments. Calling it adds its frame.`,
      explanation: `${frame.name}() has a new frame${args.length ? ` with ${frame.params.join(', ')} set from the call` : ''}. ${caller}() waits until it returns.` };
  },
  'return'(move, { before }) {
    const frames = liveFrames(before), frame = frames.at(-1), caller = frames.at(-2)?.name;
    const objects = frame.objects, pointer = objects.find(object => object.kind === 'pointer' && object.initialized && object.value !== 0 && object.target);
    const candidates = [{ label: `Keep ${frame.name}() on stack`, code: 'keepFrame', facts: { name: frame.name } }];
    if (caller) candidates.push({ label: `Remove ${caller}() from stack`, code: 'callerStays', facts: { caller } });
    if (pointer) candidates.push({ label: `delete ${pointer.name}`, code: 'returnDoesNotDelete', facts: { pointer: pointer.name } });
    for (const local of objects.filter(object => object !== pointer)) candidates.push({ label: `delete ${local.name}`, code: 'deleteNotHeap', facts: { other: local.name } });
    return { card: `Remove ${frame.name}() from stack`, candidates, hint: `${frame.name}() is finished. What happens to its frame?`,
      explanation: `${frame.name}()’s frame and its locals are gone.${caller ? ` Execution continues in ${caller}().` : ' The program has ended.'}${before.heap.length ? ' Heap objects are not part of any frame, so they remain.' : ''}` };
  },
  declare(move, { state, before, source }) {
    const entry = locate(state).get(move.id), { object } = entry, name = object.name;
    if (object.kind === 'array') {
      const values = object.children.map(child => child.initialized ? child.display : '?');
      const card = `${name} = {${values.join(', ')}}`;
      return { card, candidates: [
        { label: `${name} = {${values.map(() => '0').join(', ')}}`, code: 'arrayElements' },
        { label: `${name} = {${[...values].reverse().join(', ')}}`, code: 'arrayElements' },
        { label: `${name} = ${values.length}`, code: 'arrayIsNotOneValue', facts: { name } },
        { label: `${name} = {${values.slice(0, -1).join(', ') || '0'}}`, code: 'arrayElements' }
      ], hint: `${name} is an array in this frame. Its elements sit next to each other.`, explanation: `${name} has ${values.length} contiguous elements in the running function’s frame.` };
    }
    if (object.children.length) {
      const type = formatType(object.type);
      return { card: `${name} : ${type}`, candidates: [
        { label: `new ${type}`, code: 'newVsLocal' },
        { label: `${name} = nullptr`, code: 'newVsLocal' }
      ], hint: `${name} is declared without new.`, explanation: `${name} is a ${type} stored directly in the frame, with its members inside it.` };
    }
    if (object.kind === 'pointer') return pointerBuilder(move, { state, before, source, entry, name, previous: null });
    if (!object.initialized) return { card: `${name} uninitialized`, candidates: [
      { label: `${name} = 0`, code: 'uninitializedNotZero' }, { label: `new ${formatType(object.type)}`, code: 'newVsLocal' }
    ], hint: `${name} is declared with no initializer.`, explanation: `${name} exists, but it has no known value yet.` };
    const value = shown(object);
    return { card: `${name} = ${value}`, candidates: valueCandidates(name, value, null, move, source, before, object.type),
      hint: `${name} is a new local variable. Work out its value from the highlighted line.`, explanation: `${name} now holds ${value} in the running function’s frame.` };
  },
  write(move, { state, before, source }) {
    const entry = locate(state).get(move.id), { object } = entry, text = source.split('\n')[move.line - 1];
    if (object.kind === 'pointer') return pointerBuilder(move, { state, before, source, entry, name: writeName(before, locate(before).get(move.id), text), previous: locate(before).get(move.id).object });
    const name = writeName(before, locate(before).get(move.id), text), value = shown(object), old = locate(before).get(move.id).object;
    const candidates = [];
    const index = name.match(/^(.*)\[(\d+)\]$/);
    if (index) for (const other of [Number(index[2]) + 1, Number(index[2]) - 1]) if (other >= 0 && other < entry.parent.children.length) candidates.push({ label: `${index[1]}[${other}] = ${value}`, code: 'wrongIndex', facts: { shown: `${index[1]}[${other}]` } });
    if (name.startsWith('*')) candidates.push({ label: `${name.slice(1)} = ${value}`, code: 'writeToPointerItself', facts: { name: name.slice(1) } });
    candidates.push(...valueCandidates(name, value, old.initialized ? shown(old) : null, move, source, before, object.type));
    return { card: `${name} = ${value}`, candidates,
      hint: name.startsWith('*') ? `*${name.slice(1)} refers to the object ${name.slice(1)} points to.` : `Work out the new value of ${name}, using the values in memory.`,
      explanation: `${name} now holds ${value}${old.initialized ? ` (it was ${shown(old)})` : ''}.` };
  },
  allocate(move, { state, source }) {
    const { object } = locate(state).get(move.id), type = formatType(object.type), pointer = (source.split('\n')[move.line - 1].match(/(\w+)\s*=\s*new\b/) || [])[1];
    if (object.kind === 'array') {
      const element = formatType(object.children[0]?.type ?? 'int'), count = object.count;
      return { card: `${element}[${count}]`, candidates: [
        { label: `new ${element}(${count})`, code: 'valueVsArray' }, { label: `${element}[${count + 1}]`, code: 'wrongValue', facts: { name: 'The array length', shown: count + 1 } },
        ...(count > 1 ? [{ label: `${element}[${count - 1}]`, code: 'wrongValue', facts: { name: 'The array length', shown: count - 1 } }] : []),
        ...(pointer ? [{ label: `${pointer} = ${count}`, code: 'pointerStoresAddress', facts: { name: pointer } }] : [])
      ], hint: `new[] creates ${count} contiguous elements in dynamic storage.`, explanation: `The heap has ${count} contiguous ${element} elements. Their values are not known yet.` };
    }
    if (object.children.length) return { card: `new ${type}`, candidates: [
      { label: `${pointer || 'object'} : ${type}`, code: 'localVsNew' }, { label: 'new int(0)', code: 'wrongType' }, ...(pointer ? [{ label: `${pointer} = nullptr`, code: 'wrongType' }] : [])
    ], hint: `new ${type} creates one ${type} in dynamic storage.`, explanation: `A ${type} now exists on the heap, with its members inside it.` };
    if (!object.initialized) return { card: `new ${type}`, candidates: [
      { label: `new ${type}(0)`, code: 'uninitializedNotZero' }, { label: `${type}[1]`, code: 'valueVsArray' }, ...(pointer ? [{ label: `${pointer} = 0`, code: 'pointerStoresAddress', facts: { name: pointer } }] : [])
    ], hint: `There is no value in parentheses here.`, explanation: `One ${type} exists on the heap, but it has no known value yet.` };
    const value = shown(object);
    return { card: `new ${type}(${value})`, candidates: [
      ...plausibleValues(source, move.line, state, value).slice(0, 2).map(other => ({ label: `new ${type}(${other})`, code: 'wrongValue', facts: { name: 'The new object', shown: other } })),
      ...(/^\d+$/.test(value) && Number(value) > 0 ? [{ label: `new ${type}[${value}]`, code: 'arrayVsValue' }] : []),
      ...(pointer ? [{ label: `${pointer} = ${value}`, code: 'pointerStoresAddress', facts: { name: pointer } }] : [])
    ], hint: `new creates one ${type} in dynamic storage. Parentheses give its starting value.`, explanation: `One heap ${type} holds ${value}.` };
  },
  'delete'(move, { before, source }) {
    const { object } = locate(before).get(move.id), pointer = firstPointerTo(before, object.address, source.split('\n')[move.line - 1]), name = pointer?.name || 'pointer', array = object.kind === 'array';
    const other = flattenObjects(liveFrames(before).flatMap(frame => frame.objects)).find(item => item.kind === 'pointer' && item.initialized && item.value !== object.address && item.value !== 0);
    return { card: `${array ? 'delete[]' : 'delete'} ${name}`, candidates: [
      { label: `${array ? 'delete' : 'delete[]'} ${name}`, code: array ? 'valueDeleteMismatch' : 'arrayDeleteMismatch' },
      { label: `${name} = nullptr`, code: 'nullDoesNotFree' },
      ...(other ? [{ label: `delete ${other.name}`, code: 'wrongPointer', facts: { other: other.name } }] : []),
      { label: `*${name} = 0`, code: 'writeDoesNotFree' }
    ], hint: `${name} stores the address of the allocation to free. Was it made with new or new[]?`,
      explanation: `The allocation is gone. ${name} still stores the old address, so it is now dangling.` };
  },
  alias(move, { state }) {
    const frame = liveFrames(state).find(item => item.name === move.frame), alias = frame.aliases.find(item => item.name === move.name);
    const target = locate(state).get(alias.target), others = otherObjects(state, alias.target).filter(({ object }) => object.kind === 'value');
    return { card: `${alias.name} names ${target.label}`, candidates: [
      { label: `${alias.name} = ${shown(target.object)}`, code: 'referenceIsNotCopy', facts: { name: alias.name } },
      { label: `${alias.name} → ${target.label} at ${pointerLabel(target.object.address)}`, code: 'referenceIsNotPointer', facts: { name: alias.name } },
      ...others.slice(0, 1).map(({ label }) => ({ label: `${alias.name} names ${label}`, code: 'wrongReferent', facts: { name: alias.name } }))
    ], hint: `A reference is another name for an existing object.`, explanation: `${alias.name} is another name for ${target.label}. There is still only one object.` };
  },
  scope(move, { before }) {
    const names = move.names, frame = liveFrames(before).find(item => item.name === move.frame), name = names.join(', '), verb = names.length > 1 ? 'go' : 'goes';
    const others = (frame?.objects || []).filter(object => !names.includes(object.name));
    return { card: `${name} ${verb} out of scope`, candidates: [
      { label: `delete ${names[0]}`, code: 'scopeDoesNotDelete' },
      { label: `keep ${names[0]}`, code: 'scopeEnds', facts: { name: names[0] } },
      ...others.slice(0, 1).map(object => ({ label: `${object.name} goes out of scope`, code: 'wrongScopeVariable', facts: { other: object.name } }))
    ], hint: `The closing brace ends a block. What was declared inside it?`, explanation: `${name} ended with its block. Other locals in the frame are unaffected.` };
  }
};

function valueCandidates(name, value, old, move, source, before, type) {
  const candidates = [];
  if (type === 'bool') {
    const opposite = value === '0' ? '1' : '0';
    return [{ label: `${name} = ${opposite}`, code: 'wrongValue', facts: { name, shown: opposite } }];
  }
  if (old !== null && old !== value) candidates.push({ label: `${name} = ${old}`, code: 'staleValue', facts: { name, shown: old } });
  for (const other of plausibleValues(source, move.line, before, value)) candidates.push({ label: `${name} = ${other}`, code: 'wrongValue', facts: { name, shown: other } });
  return candidates;
}

function pointerBuilder(move, { state, before, entry, name, previous }) {
  const pointer = entry.object, card = pointerCard(state, name, pointer), located = locate(state);
  if (pointer.value === 0 && pointer.initialized) {
    const oldCard = previous?.initialized && previous.value !== 0 ? pointerCard(before, name, previous) : null;
    const freed = previous?.initialized && previous.value !== 0 && !previous.target;
    return { card, candidates: [
      ...(previous ? [{ label: `delete ${name}`, code: freed ? 'doubleDelete' : 'deleteVsNull', facts: { name } }] : []),
      ...(oldCard ? [{ label: oldCard, code: 'stalePointer', facts: { name } }] : []),
      { label: `*${name} = 0`, code: 'writeThroughPointer', facts: { name } },
      ...otherObjects(state, pointer.id).map(other => ({ label: `${name} → ${other.label} at ${pointerLabel(other.object.address)}`, code: 'wrongTarget', facts: { name } }))
    ],
      hint: `nullptr means ${name} has no target.`, explanation: `${name} stores nullptr: it has no target.${freed ? ' Clearing it removes the dangling address.' : ' Nothing was freed by this line.'}` };
  }
  if (!pointer.initialized) return { card: `${name} uninitialized`, candidates: [{ label: `${name} = nullptr`, code: 'uninitializedNotZero' }, { label: `*${name} = 0`, code: 'writeThroughPointer', facts: { name } }], hint: `${name} is declared with no initializer.`, explanation: `${name} exists, but what it stores is unknown. Do not dereference it.` };
  const target = pointer.target ? located.get(pointer.target) : null, address = pointerLabel(pointer.value);
  const candidates = [];
  if (previous?.initialized && previous.value !== 0) { const oldCard = pointerCard(before, name, previous); if (oldCard) candidates.push({ label: oldCard, code: 'stalePointer', facts: { name } }); }
  if (target && !target.object.children.length && target.object.initialized) candidates.push({ label: `${name} = ${shown(target.object)}`, code: 'pointerStoresAddress', facts: { name } });
  // A struct's first member shares its address, so it would not be a different address to reason about.
  for (const other of otherObjects(state, target?.object.id).filter(item => item.object.id !== pointer.id && item.object.address !== pointer.value)) candidates.push({ label: `${name} → ${other.label} at ${pointerLabel(other.object.address)}`, code: 'wrongTarget', facts: { name } });
  if (target?.parent) for (const sibling of target.parent.children.filter(item => item !== target.object)) candidates.unshift({ label: `${name} → ${located.get(sibling.id).region === 'heap' ? `[${target.parent.children.indexOf(sibling)}]` : located.get(sibling.id).label} at ${pointerLabel(sibling.address)}`, code: 'wrongAddress', facts: { name } });
  candidates.push({ label: `${name} = nullptr`, code: 'notNull', facts: { name } });
  return { card, candidates, hint: `A pointer stores the address where its target begins. Which object does the highlighted line give it?`,
    explanation: `${name} stores ${address}${target ? `, the address of ${target.region === 'heap' ? (target.object === target.root ? 'the heap object' : `that element`) : target.label}` : ''}.` };
}

/** Walks the program once and returns the moves a student makes, with the engine step each one ends at. */
export function traceMoves(source) {
  const compiled = compile(source);
  const errors = compiled.notes.filter(note => note.kind === 'error').map(note => ({ line: note.line, message: note.message }));
  if (!compiled.runnable) return { errors: errors.length ? errors : [{ line: null, message: 'This program cannot run. It needs a main() function.' }], warnings: [], moves: [], initial: null };
  const sim = compiled.sim, lines = source.split('\n'), moves = [], warnings = [];
  const initial = snapshot(sim);
  let state = initial, open = null, removals = [], userLine = initial.line;
  const frameLines = new Map(), returnLines = new Map();
  const fail = (line, text) => ({ errors: [{ line, message: text }], warnings, moves: [], initial });

  const finish = () => { open = null; };
  const flushRemovals = () => {
    for (const removal of removals) moves.push({ kind: 'scope', frame: removal.frame, names: removal.names, line: removal.closeLine, step: removal.step, state: removal.state, before: removal.before,
      target: removal.ids.length === 1 ? { object: removal.ids[0] } : { frame: removal.frame } });
    removals = [];
  };
  const add = move => { finish(); flushRemovals(); moves.push(move); open = move; return move; };

  let finished = false;
  for (let guard = 0; guard < LIMITS.steps; guard++) {
    if (sim.atEnd) { finished = true; break; }
    if (sim.isBlockingUntilCin) return fail(state.line, 'This program reads input with cin. A level runs without a student typing, so give the variable a value in the code instead.');
    const before = state;
    // Inside a constructor the engine reports the class's lines; the student is reading the statement that made the object.
    if (before.line && !liveFrames(before).at(-1)?.special && !before.frames.at(-1)?.library) userLine = before.line;
    const line = userLine;
    try { advance(sim); } catch (error) { return fail(line, error.message); }
    state = snapshot(sim);
    const bad = state.events.find(event => ['undefined_behavior', 'crash', 'assertion_failure'].includes(event.kind));
    if (bad) return fail(state.line ?? line, `This program stops with an error when it runs: ${bad.message}`);

    const framesBefore = liveFrames(before), framesNow = liveFrames(state);
    const top = framesNow.at(-1), library = state.frames.at(-1)?.library;
    if (top && before.line && top.declLine !== before.line && !library && !top.special) {
      frameLines.set(framesNow.length, before.line);
      if (/\breturn\b/.test(lines[before.line - 1] || '')) returnLines.set(framesNow.length, before.line);
    }
    const was = locate(before), now = locate(state);
    const inSpecial = top?.special || framesBefore.at(-1)?.special;

    // Library code that manages memory (std::string, std::vector) has no moves a student could make.
    if ((library || before.frames.at(-1)?.library) && state.heap.length !== before.heap.length) return fail(line, 'This program uses a library type that manages heap memory itself, such as std::string or std::vector. Levels model memory the program manages directly.');

    // A frame ending: its locals were destroyed on the steps just before, so they merge into this move.
    if (framesNow.length < framesBefore.length) {
      const ended = framesBefore.at(-1);
      if (ended.special) { if (open) { open.step = state.steps; open.state = state; } }
      else {
        const pending = removals.filter(removal => removal.frameDepth === framesBefore.length);
        removals = removals.filter(removal => !pending.includes(removal));
        const preceding = pending[0]?.before ?? before;
        const endLine = source.slice(0, ended.endOffset ?? 0).split('\n').length;
        finish(); flushRemovals();
        moves.push({ kind: 'return', line: returnLines.get(framesBefore.length) ?? endLine, step: state.steps, state, before: preceding, frame: ended.name, target: { frame: ended.name } });
        frameLines.delete(framesBefore.length); returnLines.delete(framesBefore.length);
        if (!framesNow.length) { finished = true; break; }
      }
    }
    if (framesNow.length > framesBefore.length && !top.special && !library) {
      add({ kind: 'call', line, step: state.steps, state, before, frame: top.name, awaiting: top.params.length, target: { region: 'stack' } });
    }
    if (!framesNow.length) continue;

    // Heap additions and removals.
    for (const root of state.heap) if (!was.has(root.id)) add({ kind: 'allocate', line, step: state.steps, state, before, id: root.id, target: { region: 'heap' } });
    for (const root of before.heap) if (!now.has(root.id)) add({ kind: 'delete', line, step: state.steps, state, before, id: root.id, target: { object: root.id } });

    // Locals appearing and disappearing, including reference bindings.
    const addedObjects = [], removed = new Map();
    framesNow.forEach((frame, index) => {
      if (frame.special || frame.library || framesBefore[index]?.name !== frame.name && index < framesBefore.length) return;
      for (const object of frame.objects) if (!was.has(object.id)) addedObjects.push({ object, frame, index });
    });
    framesBefore.forEach((frame, index) => {
      if (frame.special || index >= framesNow.length) return;
      const current = framesNow[index];
      const gone = frame.objects.filter(object => !now.has(object.id));
      const goneAliases = frame.aliases.filter(alias => !current.aliases.some(item => item.name === alias.name));
      if (gone.length || goneAliases.length) removed.set(index, { frame, gone, goneAliases });
    });
    for (const [index, { frame, gone, goneAliases }] of removed) {
      // Hold until the next step: if the frame ends next, these are part of its return.
      // The engine reports a block's first line; the student reads its closing brace.
      const from = frameLines.get(index + 1) ?? line;
      const close = lines.findIndex((text, position) => position >= from - 1 && text.includes('}'));
      removals.push({ frame: frame.name, frameDepth: index + 1, closeLine: close + 1 || line, names: [...gone.map(object => object.name), ...goneAliases.map(alias => alias.name)], ids: gone.map(object => object.id), line, step: state.steps, state, before });
    }
    const awaitingCall = open?.kind === 'call' && open.awaiting ? open : null;
    const parameterAdded = entry => awaitingCall && entry.index === framesNow.length - 1 && top.params.includes(entry.object.name);
    const declared = addedObjects.filter(entry => !parameterAdded(entry));
    if (awaitingCall) {
      const bound = top.params.filter(parameter => top.objects.some(object => object.name === parameter) || top.aliases.some(alias => alias.name === parameter)).length;
      if (bound === top.params.length) { awaitingCall.step = state.steps; awaitingCall.state = state; awaitingCall.awaiting = 0; }
      else if (addedObjects.length || top.aliases.length) { awaitingCall.step = state.steps; awaitingCall.state = state; }
    }
    const primary = declared.filter(entry => entry.object.initialized !== false || entry.object.children.some(child => child.initialized));
    const silent = declared.filter(entry => !primary.includes(entry));
    if (primary.length) for (const entry of silent) warnings.push({ line: lines.findIndex(text => new RegExp(`\\b${entry.object.name}\\b`).test(text)) + 1 || line, message: `${entry.object.name} is declared without a value, so it has no step of its own. It appears with the next statement.` });
    for (const entry of primary.length ? primary : silent) {
      add({ kind: 'declare', line, step: state.steps, state, before, frame: entry.frame.name, id: entry.object.id, target: { frame: entry.frame.name } });
    }
    if (!awaitingCall) framesNow.forEach((frame, index) => {
      if (frame.special || frame.library) return;
      for (const alias of frame.aliases) {
        const known = framesBefore[index]?.name === frame.name && framesBefore[index].aliases.some(item => item.name === alias.name);
        if (!known) add({ kind: 'alias', line, step: state.steps, state, before, frame: frame.name, name: alias.name, target: { object: alias.target } });
      }
    });

    // Values changing.
    for (const [id, entry] of now) {
      const previous = was.get(id);
      if (!previous || !isLeaf(entry.object)) continue;
      const a = previous.object, b = entry.object;
      if (a.initialized === b.initialized && a.value === b.value) continue;
      if (!b.initialized || inSpecial) continue; // Destructors clearing members are not student moves.
      if (open?.kind === 'allocate' && entry.root.id === open.id && !a.initialized) { open.step = state.steps; open.state = state; continue; }
      if (!removed.size) add({ kind: 'write', line, step: state.steps, state, before, id, target: { object: id } });
    }
  }
  if (!finished) return fail(state.line, `This program did not finish within ${LIMITS.steps.toLocaleString('en-US')} engine steps. Check for a loop that never ends.`);
  flushRemovals();
  if (moves.some((move, index) => move.kind === 'call' && moves.slice(0, index).some(earlier => earlier.kind === 'call' && earlier.frame === move.frame) && liveFrames(move.before).some(frame => frame.name === move.frame))) {
    warnings.push({ line: null, message: 'This program is recursive. Frames of the same function share a destination name, so dropping on either copy of the frame counts.' });
  }
  return { errors: [], warnings, moves, initial };
}

// Loop bookkeeping is noise on the first pass: the counter, and iterations past the first few.
function defaultHidden(moves, source) {
  const lines = source.split('\n'), seen = new Map();
  return moves.map(move => {
    const text = lines[move.line - 1] || '';
    const name = move.kind === 'scope' ? move.names[0] : move.kind === 'declare' || move.kind === 'write' ? move.state && locate(move.state).get(move.id)?.object.name : null;
    if (/\bfor\s*\(/.test(text) && name && new RegExp(`\\b${name}\\b`).test(text) && ['declare', 'write', 'scope'].includes(move.kind)) return 'loop counter';
    if (move.kind === 'scope' && /^(i|j|k)$/.test(name || '')) return 'loop counter';
    const key = `${move.kind}:${move.line}`, count = (seen.get(key) || 0) + 1; seen.set(key, count);
    return count > REPEAT_LIMIT ? `repeat of line ${move.line}` : null;
  });
}

const slug = title => String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'level';
export const moveKey = move => `${move.line}:${move.kind}:${move.card}`;

function completionQuestion(moves, finalBefore) {
  const leaked = finalBefore?.heap.length || 0;
  if (leaked) return { transfer: `When this program ends, ${leaked} heap allocation${leaked === 1 ? ' is' : 's are'} still live. Which line should free ${leaked === 1 ? 'it' : 'them'}?`, answer: 'Anything created with new stays until delete runs on its address. Add the matching delete (or delete[]) before the last pointer to it goes away.' };
  const allocated = moves.some(move => move.kind === 'allocate');
  if (allocated) return { transfer: 'Which objects in this program lived on the heap, and what ended each one’s lifetime?', answer: 'Heap objects last until delete frees them. Locals end when their block or function ends.' };
  return { transfer: 'Which variable in this program ended first, and why?', answer: 'Locals end with their block or function, so a called function’s variables end before its caller’s.' };
}

/**
 * Builds a playable level. `hidden` lists move keys to skip (true) or force on (false);
 * anything not listed follows the defaults for loops.
 */
export function generateLevel(source, meta = {}, { hidden = {} } = {}) {
  const trace = traceMoves(source);
  if (trace.errors.length) return { ok: false, errors: trace.errors, warnings: trace.warnings, moves: [], lesson: null };
  const functions = [...new Set(trace.moves.filter(move => move.kind === 'call').map(move => move.frame))];
  const defaults = defaultHidden(trace.moves, source);
  const built = trace.moves.map((move, index) => {
    const context = { state: move.state, before: move.before, source, functions };
    const result = builders[move.kind](move, context);
    return { ...move, card: result.card, result, defaultHidden: defaults[index] };
  });
  // Later occurrences of the same line and card (a second loop iteration) keep their own keys.
  const counts = new Map();
  for (const move of built) { const base = moveKey(move), seen = counts.get(base) || 0; counts.set(base, seen + 1); move.key = seen ? `${base}#${seen}` : base; }

  let visible = built.filter(move => hidden[move.key] === undefined ? !move.defaultHidden : !hidden[move.key]);
  const warnings = [...trace.warnings], errors = [];
  if (!visible.length) errors.push({ line: null, message: 'This program never changes memory, so there is nothing to place. Add a variable, a function call, or a new.' });
  if (visible.length > MAX_STEPS) errors.push({ line: null, message: `This level has ${visible.length} steps; the limit is ${MAX_STEPS}. Hide some steps or shorten the program.` });

  const steps = [];
  let shownState = trace.initial;
  for (const move of visible) {
    const target = resolveTarget(shownState, move.target);
    if (!target) { errors.push({ line: move.line, message: `“${move.card}” changes something that an earlier hidden step creates. Show that step, or hide this one too.`, key: move.key }); shownState = move.state; continue; }
    const { card, candidates, hint, explanation } = move.result;
    const facts = { line: move.line, name: move.name ?? move.frame ?? card.split(' ')[0] };
    const wrong = pick(candidates, card);
    if (wrong.length < 2) warnings.push({ line: move.line, message: `“${card}” has only ${wrong.length + 1} cards, because the program offers few believable mistakes here. You can add your own.` });
    const errorsByIndex = {};
    wrong.forEach((item, index) => { errorsByIndex[index + 1] = message(item.code, { ...facts, shown: item.label, ...item.facts }); });
    steps.push({ line: move.line, prompt: 'Update memory for the highlighted line.', choices: [card, ...wrong.map(item => item.label)], target, when: { step: move.step },
      hint, explanation, errors: errorsByIndex, targetError: TARGET_ERRORS[move.kind === 'declare' ? 'declare' : move.kind] ?? TARGET_ERRORS.write, kind: move.kind, codes: wrong.map(item => item.code), key: move.key });
    shownState = move.state;
  }

  const title = String(meta.title || 'Untitled level').trim();
  const question = completionQuestion(visible, trace.moves.at(-1)?.before);
  const lesson = { id: meta.id || slug(title), title, navTitle: meta.navTitle || title, objective: meta.objective || '', source, steps,
    transfer: meta.transfer || question.transfer, answer: meta.answer || question.answer, engine: ENGINE, generated: true };
  if (!errors.length) {
    try { prepareLesson(lesson); }
    catch (error) { errors.push({ line: null, message: `The generated level did not replay correctly: ${error.message}` }); }
  }
  const summary = built.map(move => ({ key: move.key, line: move.line, kind: move.kind, card: move.card, hidden: !visible.includes(move), defaultHidden: move.defaultHidden || null }));
  return { ok: !errors.length, errors, warnings, moves: summary, lesson: errors.length ? null : lesson };
}
