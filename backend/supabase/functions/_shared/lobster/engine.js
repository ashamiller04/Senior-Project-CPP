// Copied from src/engine.js by backend/scripts/sync-leak-check.mjs. Edit the original, then rerun npm run sync:leak-check.
import ProgramModule from 'lobster-vis/dist/js/core/compilation/Program.js';
import SimulationModule from 'lobster-vis/dist/js/core/runtime/Simulation.js';
import 'lobster-vis/dist/js/lib/standard.js';

const { Program, SourceFile } = ProgramModule;
const { Simulation } = SimulationModule;
const referenceLifetimes = new WeakMap();
export const LIMITS = { source: 12000, steps: 20000, frames: 32, bytes: 32768, elements: 256 };
export const hex = address => `0x${address.toString(16).toUpperCase()}`;

function describe(object, name = object.name || 'allocated object', depth = 0) {
  const item = { id: String(object.objectId), name, type: object.type.toString(), address: object.address,
    size: object.size, alive: object.isAlive, kind: 'object', children: [] };
  if (depth > 4) { item.truncated = true; return item; }
  if (object.type.isAtomicType()) {
    // Observe the engine value without advancing execution or adding a C++ read.
    const value = object.getValue();
    item.initialized = value._isValid;
    item.valid = value.isValid;
    item.value = item.initialized ? value.rawValue : null;
    item.kind = object.type.isPointerType() ? 'pointer' : 'value';
    if (item.kind === 'pointer' && item.initialized) {
      const original = value.type.pointedObject || value.type.arrayObject;
      item.targetRoot = original ? String(original.objectId) : null;
      item.onePast = !!value.type.arrayObject && value.rawValue === value.type.arrayObject.address + value.type.arrayObject.size;
    }
    item.display = !item.initialized ? 'uninitialized' : item.kind === 'pointer'
      ? item.value === 0 ? 'nullptr' : hex(item.value)
      : object.type.valueToString(value.rawValue);
  } else if (object.type.isBoundedArrayType()) {
    item.kind = 'array';
    item.count = object.type.numElems;
    item.children = object.getArrayElemSubobjects().slice(0, 64).map((child, i) => describe(child, `[${i}]`, depth + 1));
    item.truncated = item.count > 64;
  } else if (object.type.isCompleteClassType()) {
    item.children = object.data.subobjects.slice(0, 32).map(child => describe(child, child.name || 'base object', depth + 1));
  }
  return item;
}

function sourcePosition(sim) {
  const runtime = sim.execStack.at(-1);
  if (!runtime) return null;
  const ref = runtime.model.sourceReference || runtime.model.getNearestSourceReference?.();
  return ref?.sourceFile.name === 'main.cpp' ? { line: ref.line, column: ref.column } : null;
}

export function snapshot(sim) {
  const frames = sim.memory.stack.frames.map(frame => {
    const refs = referenceLifetimes.get(sim)?.get(frame) || new Map();
    const model = frame.func.model, declaration = model.declaration, range = model.sourceReference;
    return { name: declaration.name, library: !!model.context.isLibrary,
      // Constructor and destructor frames are implementation detail of creating or destroying an object.
      special: !!(declaration.isConstructor || declaration.isDestructor),
      params: (declaration.parameterDeclarations || []).map(parameter => parameter.name ?? null),
      declLine: range?.line ?? null, endOffset: range?.end ?? null,
      objects: frame.localObjects.filter(object => object.isAlive).map(object => describe(object)),
      aliases: [...refs.values()].flatMap(({ entity, target }) => target.isAlive
        ? [{ name: entity.name, target: String(target.objectId), address: target.address }] : []) };
  });
  // Lobster keys heap objects by address and allocates downward; list them in allocation order instead.
  const heap = Object.values(sim.memory.heap.objectMap).sort((a, b) => a.objectId - b.objectId).map(object => describe(object));
  const statics = Object.values(sim.memory.staticObjects).filter(object => object.isAlive).map(object => ({ ...describe(object), library: !!object.def?.context.isLibrary }));
  const flatten = objects => objects.flatMap(object => [object, ...flatten(object.children)]);
  const roots = [...frames.flatMap(frame => flatten(frame.objects)), ...flatten(statics)];
  const all = [...roots, ...flatten(heap)];
  for (const object of all.filter(object => object.kind === 'pointer' && object.initialized && object.value !== 0)) {
    // Prefer a pointed-to element over its enclosing array, which shares its address.
    const root = object.targetRoot ? all.find(item => item.id === object.targetRoot) : null;
    const candidates = object.onePast ? [] : (root ? flatten([root]) : all).filter(target => target.address === object.value && target.alive);
    const target = candidates.find(target => target.kind !== 'array') || candidates[0];
    object.target = target?.id || null;
    object.targetName = target?.name || null;
    object.pointerState = !object.valid ? 'dangling or invalid' : object.onePast ? 'one past end; cannot dereference' : target ? 'live' : 'outside displayed objects';
  }
  const reachable = new Set();
  const visit = object => {
    if (reachable.has(object.id)) return;
    reachable.add(object.id);
    object.children.forEach(visit);
    if (object.target) { const target = all.find(item => item.id === object.target); if (target) visit(target); }
  };
  roots.forEach(visit);
  const containsReachable = object => reachable.has(object.id) || object.children.some(containsReachable);
  return { frames, heap, statics, line: sourcePosition(sim)?.line || null, steps: sim.stepsTaken,
    atEnd: sim.atEnd, blocked: sim.isBlockingUntilCin, output: sim.allOutput,
    events: Object.entries(sim.eventsOccurred).flatMap(([kind, messages]) => messages.map(message => ({ kind, message }))),
    unreachable: heap.filter(object => !containsReachable(object)).map(object => object.id) };
}

export function compile(source) {
  if (typeof source !== 'string' || source.length > LIMITS.source) throw new Error(`Keep source under ${LIMITS.source} characters.`);
  const program = new Program([new SourceFile('main.cpp', source)], new Set(['main.cpp']));
  const notes = program.notes.allNotes.map(note => ({ kind: note.kind, message: note.message,
    line: note.primarySourceReference?.line || null }));
  if (!program.isRunnable()) return { notes, runnable: false, sim: null };
  const sim = new Simulation(program);
  // References have scope lifetimes separate from their pointee. A frame's lookup
  // table retains old bindings, so observe bind/unbind events instead of using it
  // as an assertion that a reference is still in scope.
  const references = new Map();
  referenceLifetimes.set(sim, references);
  const trackFrame = frame => {
    const active = new Map(); references.set(frame, active);
    frame.observable.addListener({ _act: { referenceBound: ({ data }) => {
      const entity = data.entity, target = data.object;
      active.set(entity.entityId, { entity, target });
      const listener = { _act: { referenceUnbound: ({ data: unbound }) => {
        if (unbound.entityId !== entity.entityId) return;
        active.delete(entity.entityId);
        target.observable.removeListener(listener, 'referenceUnbound');
      } } };
      target.observable.addListener(listener, 'referenceUnbound');
    } } }, 'referenceBound');
  };
  sim.memory.stack.frames.forEach(trackFrame);
  sim.memory.observable.addListener({ _act: {
    framePushed: ({ data }) => trackFrame(data),
    framePopped: ({ data }) => references.delete(data)
  } }, ['framePushed', 'framePopped']);
  // Protect dynamic allocations BEFORE constructing array elements.
  const heap = sim.memory.heap;
  const allocate = heap.allocateNewObject.bind(heap);
  heap.allocateNewObject = type => {
    if (type.size > LIMITS.bytes || (type.isBoundedArrayType() && type.numElems > LIMITS.elements)) {
      throw new Error('Allocation is too large for this teaching sandbox (maximum 256 array elements / 32 KiB per object).');
    }
    return allocate(type);
  };
  return { notes, runnable: true, sim };
}

export function advance(sim) {
  if (sim.stepsTaken >= LIMITS.steps) throw new Error('Execution limit reached. Reset the run or simplify the program.');
  if (sim.memory.stack.frames.length >= LIMITS.frames) throw new Error('Call stack limit reached (32 frames). Check recursive calls.');
  sim.stepForward();
  const bytes = Object.values(sim.memory.heap.objectMap).reduce((sum, object) => sum + object.size, 0);
  if (bytes > LIMITS.bytes) throw new Error('Live heap limit reached (32 KiB). Free allocations or reduce their size.');
}

export function meaningfulStep(sim) {
  const before = snapshot(sim);
  const signature = state => JSON.stringify([state.frames.filter(frame => !frame.library), state.heap, state.statics.filter(object => !object.library), state.line, state.output, state.events, state.atEnd]);
  const previous = signature(before);
  for (let i = 0; i < 400 && !sim.atEnd && !sim.isBlockingUntilCin; i++) {
    advance(sim);
    const state = snapshot(sim);
    if (signature(state) !== previous) return state;
  }
  return snapshot(sim);
}

export function matches(state, condition) {
  // `name[i]` selects element i of a local array.
  const local = (frame, name) => {
    const [, base, index] = String(name).match(/^(\w+)(?:\[(\d+)\])?$/) || [];
    const object = state.frames.find(item => item.name === frame)?.objects.find(object => object.name === base);
    return index === undefined ? object : object?.children[Number(index)];
  };
  // Pointer/alias targets: 'heap', 'heap:I', 'heap:I:J', or a local (optionally in another frame).
  const address = (frame, target) => {
    const heap = String(target).match(/^heap(?::(\d+))?(?::(\d+))?$/);
    if (heap) {
      const allocation = state.heap[Number(heap[1] || 0)];
      return heap[2] === undefined ? allocation?.address : allocation?.children[Number(heap[2])]?.address;
    }
    return local(frame, target)?.address;
  };
  // Generated levels name the exact engine step; authored lessons use the semantic conditions below.
  if ('step' in condition && state.steps !== condition.step) return false;
  if (condition.frames && JSON.stringify(state.frames.map(frame => frame.name)) !== JSON.stringify(condition.frames)) return false;
  if ('heapCount' in condition && state.heap.length !== condition.heapCount) return false;
  if (condition.local) {
    const [frame, name, value] = condition.local; const object = local(frame, name);
    if (!object?.initialized || object.value !== value) return false;
  }
  if (condition.heapValue) {
    const [index, value] = condition.heapValue; const object = state.heap[index];
    if (!object?.initialized || object.value !== value) return false;
  }
  if (condition.arraySize) {
    const [index, count] = condition.arraySize;
    if (state.heap[index]?.count !== count) return false;
  }
  if (condition.element) {
    const [index, element, value] = condition.element; const object = state.heap[index]?.children[element];
    if (!object?.initialized || object.value !== value) return false;
  }
  if (condition.pointer) {
    const [frame, name, target, targetFrame = frame] = condition.pointer; const object = local(frame, name);
    if (!object?.initialized || object.kind !== 'pointer') return false;
    const expected = address(targetFrame, target);
    if (expected === undefined || object.value !== expected) return false;
  }
  if (condition.alias) {
    const [frame, name, target, targetFrame = frame] = condition.alias;
    const alias = state.frames.find(item => item.name === frame)?.aliases.find(item => item.name === name);
    if (!alias || alias.target !== local(targetFrame, target)?.id) return false;
  }
  if (condition.absent && local(...condition.absent)) return false;
  if ('unreachableCount' in condition && state.unreachable.length !== condition.unreachableCount) return false;
  return true;
}

export function prepareLesson(lesson) {
  const result = compile(lesson.source);
  if (!result.runnable) throw new Error(`Lesson does not compile: ${result.notes.map(note => note.message).join(' ')}`);
  const sim = result.sim;
  const initial = snapshot(sim);
  const checkpoints = [];
  for (const step of lesson.steps) {
    let state;
    do {
      if (sim.atEnd || sim.isBlockingUntilCin) throw new Error(`Missing lesson checkpoint at line ${step.line}.`);
      advance(sim);
      state = snapshot(sim);
    } while (!matches(state, step.when));
    checkpoints.push(state);
  }
  return { initial, checkpoints };
}
