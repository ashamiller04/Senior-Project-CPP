import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile, snapshot, advance, prepareLesson, matches, LIMITS, meaningfulStep } from '../src/engine.js';
import { validateMove } from '../src/interaction.js';
const lessons = JSON.parse(readFileSync(new URL('../content/puzzles.json', import.meta.url))).lessons;
function run(source, until = state => state.atEnd) {
  const result = compile(source); assert.equal(result.runnable, true, JSON.stringify(result.notes));
  let state = snapshot(result.sim);
  while (!until(state) && !result.sim.atEnd && !result.sim.isBlockingUntilCin) { advance(result.sim); state = snapshot(result.sim); }
  return { state, sim: result.sim };
}
for (const lesson of lessons) test(`Every ${lesson.id} checkpoint comes from real Lobster execution`, () => {
  const result = prepareLesson(lesson);
  assert.equal(result.checkpoints.length, lesson.steps.length);
  let lastStep = 0;
  lesson.steps.forEach((step, i) => {
    assert.ok(matches(result.checkpoints[i], step.when));
    assert.ok(result.checkpoints[i].steps > lastStep); lastStep = result.checkpoints[i].steps;
    assert.equal(lesson.source.split('\n')[step.line - 1] !== undefined, true);
  });
});
test('A reference shares object identity and tracks writes, without a copied object', () => {
  const result = prepareLesson(lessons.find(lesson => lesson.id === 'aliases'));
  const frame = result.checkpoints[4].frames[0];
  assert.equal(frame.objects.length, 2);
  const x = frame.objects.find(object => object.name === 'x');
  assert.equal(x.value, 12); assert.equal(frame.aliases[0].target, x.id);
});
test('delete frees heap data but preserves a dangling pointer until null assignment', () => {
  const result = prepareLesson(lessons.find(lesson => lesson.id === 'placement'));
  const state = result.checkpoints[4];
  const p = state.frames[0].objects.find(object => object.name === 'p');
  assert.equal(state.heap.length, 0); assert.equal(p.initialized, true); assert.equal(p.valid, false);
  assert.equal(p.value, result.checkpoints[3].heap[0].address);
  assert.equal(result.checkpoints[5].frames[0].objects.find(object => object.name === 'p').value, 0);
});
test('Uninitialized array cells are never exposed as known random values', () => {
  const state = prepareLesson(lessons.find(lesson => lesson.id === 'arrays')).checkpoints[2];
  assert.equal(state.heap[0].count, 3);
  state.heap[0].children.forEach(object => { assert.equal(object.initialized, false); assert.equal(object.value, null); });
});
test('Heap data outlives the called function and is reached by the caller', () => {
  const lesson = lessons.find(lesson => lesson.id === 'lifetime');
  const { checkpoints } = prepareLesson(lesson);
  const returnStep = lesson.steps.findIndex(step => step.line === 3);
  // Regression: the return on line 3 once also initialized numberPtr (line 7) and popped the frame silently.
  assert.equal(lesson.steps[returnStep].choices[0], 'Remove createNumber() from stack');
  assert.equal(lesson.steps[returnStep].target, 'frame:createNumber');
  const returned = checkpoints[returnStep];
  assert.deepEqual(returned.frames.map(frame => frame.name), ['main']);
  assert.equal(returned.frames[0].objects.length, 0, 'numberPtr is not initialized by the return itself');
  assert.equal(returned.heap[0].value, 7);
  const next = lesson.steps[returnStep + 1];
  assert.equal(next.line, 7); assert.equal(next.target, 'frame:main');
  const caller = checkpoints[returnStep + 1].frames[0].objects.find(object => object.name === 'numberPtr');
  assert.equal(caller.value, checkpoints[returnStep + 1].heap[0].address);
});
test('Lesson catalog version 2 has fifteen distinct, fully authored lessons', () => {
  const catalog = JSON.parse(readFileSync(new URL('../content/puzzles.json', import.meta.url)));
  assert.equal(catalog.version, 2);
  assert.equal(lessons.length, 15);
  assert.equal(new Set(lessons.map(lesson => lesson.id)).size, lessons.length);
  for (const lesson of lessons) {
    const lines = lesson.source.split('\n');
    assert.match(lesson.source, /return 0;\n}$/, `${lesson.id} ends main() with return 0;`);
    for (const key of ['title', 'objective', 'transfer', 'answer']) assert.ok(lesson[key]?.trim(), `${lesson.id}.${key}`);
    lesson.steps.forEach((step, i) => {
      const label = `${lesson.id}/${i}`;
      assert.ok(lines[step.line - 1]?.trim(), `${label} highlights a nonblank line`);
      assert.equal(step.choices.length, 4, label);
      assert.equal(new Set(step.choices).size, 4, `${label} choices are distinct`);
      for (const key of ['hint', 'explanation', 'targetError']) assert.ok(step[key]?.trim(), `${label}.${key}`);
      assert.deepEqual(Object.keys(step.errors).sort(), ['1', '2', '3'], `${label} explains every wrong choice`);
      for (const text of Object.values(step.errors)) assert.ok(!text.includes(step.choices[0]), `${label} error does not quote the answer`);
      assert.ok(/^(stack|heap|frame:\w+|heap:\d+(:\d+)?|object:\w+:\w+(:\d+)?)$/.test(step.target), `${label} target ${step.target}`);
    });
  }
});
test('Every frame push and pop in a lesson is its own explicit move', () => {
  for (const lesson of lessons) {
    const { initial, checkpoints } = prepareLesson(lesson);
    lesson.steps.forEach((step, i) => {
      const before = (i ? checkpoints[i - 1] : initial).frames.map(frame => frame.name);
      const after = checkpoints[i].frames.map(frame => frame.name);
      const label = `${lesson.id}/${i} (line ${step.line})`;
      if (after.length < before.length) {
        assert.equal(after.length, before.length - 1, `${label} pops one frame`);
        assert.equal(step.choices[0], `Remove ${before.at(-1)}() from stack`, label);
        assert.equal(step.target, `frame:${before.at(-1)}`, label);
      } else if (after.length > before.length) {
        assert.equal(after.length, before.length + 1, `${label} pushes one frame`);
        assert.ok(step.choices[0].startsWith(`${after.at(-1)}(`), label);
        assert.equal(step.target, 'stack', label);
      } else assert.deepEqual(after, before, `${label} keeps the same frames`);
    });
  }
});
test('A variable that appears in an existing frame is named on the highlighted line', () => {
  for (const lesson of lessons) {
    const { initial, checkpoints } = prepareLesson(lesson);
    const lines = lesson.source.split('\n');
    lesson.steps.forEach((step, i) => {
      const before = (i ? checkpoints[i - 1] : initial).frames;
      checkpoints[i].frames.forEach((frame, depth) => {
        if (before[depth]?.name !== frame.name) return;  // A new call frame starts with its parameters.
        const names = new Set([...before[depth].objects, ...before[depth].aliases].map(object => object.name));
        for (const object of [...frame.objects, ...frame.aliases].filter(object => !names.has(object.name))) {
          assert.match(lines[step.line - 1], new RegExp(`\\b${object.name}\\b`), `${lesson.id}/${i}: ${object.name} appears on line ${step.line}`);
        }
      });
    });
  }
});
test('Heap snapshots list allocations in creation order', () => {
  const { state } = run('int main(){int* a=new int(1); int* b=new int(2); return 0;}', state => state.heap.length === 2 && state.frames[0]?.objects.length === 2);
  assert.deepEqual(state.heap.map(object => object.value), [1, 2]);
  assert.ok(matches(state, { pointer: ['main', 'b', 'heap:1'] }));
  assert.ok(!matches(state, { pointer: ['main', 'b', 'heap:0'] }));
});
test('Checkpoint conditions reach array elements, other frames, and ended scopes', () => {
  const pointer = prepareLesson(lessons.find(lesson => lesson.id === 'pointer-arithmetic')).checkpoints;
  assert.ok(matches(pointer[3], { pointer: ['main', 'cursor', 'temps[1]'] }));
  assert.ok(!matches(pointer[3], { pointer: ['main', 'cursor', 'temps[0]'] }));
  const parameters = prepareLesson(lessons.find(lesson => lesson.id === 'parameters')).checkpoints;
  assert.ok(matches(parameters[4], { alias: ['addByReference', 'ref', 'score', 'main'] }));
  assert.ok(matches(parameters[7], { pointer: ['addByPointer', 'ptr', 'score', 'main'] }));
  assert.ok(!matches(parameters[7], { pointer: ['addByPointer', 'ptr', 'score'] }), 'Targets default to the pointer’s own frame');
  const scope = prepareLesson(lessons.find(lesson => lesson.id === 'scope')).checkpoints;
  assert.ok(!matches(scope[2], { absent: ['main', 'bonus'] }));
  assert.ok(matches(scope[3], { absent: ['main', 'bonus'] }));
  const leak = prepareLesson(lessons.find(lesson => lesson.id === 'leak')).checkpoints;
  assert.equal(leak[3].unreachable.length, 1);
  assert.equal(leak.at(-1).heap[0].value, 40, 'The reassigned allocation is still leaked after main() returns');
});
test('An inner-block reference disappears even when its original object stays alive', () => {
  const result = compile('int main(){int x=5; {int& ref=x; ref=7;} x=9; return 0;}');
  let sawAlias = false, sawAfter = false;
  while (!result.sim.atEnd) {
    advance(result.sim); const state = snapshot(result.sim); const frame = state.frames[0];
    if (frame?.aliases.length) sawAlias = true;
    if (frame?.objects.find(object=>object.name==='x')?.value === 9) { assert.equal(frame.aliases.length, 0); sawAfter = true; }
  }
  assert.ok(sawAlias && sawAfter);
});
test('Editing names, values, array sizes, functions, and branch logic changes the simulation', () => {
  const source = 'int twice(int n) { return n * 2; } int main(){ int count=4; int* values=new int[count]; for(int i=0;i<count;i++){values[i]=twice(i+1);} if(count==4){values[1]=99;} return 0; }';
  const { state } = run(source);
  assert.equal(state.heap[0].count, 4);
  assert.deepEqual(state.heap[0].children.map(object => object.value), [2,99,6,8]);
});
test('Setting a pointer to nullptr does not free its allocation', () => {
  const { state } = run('int main(){int* lost=new int(77); lost=nullptr; return 0;}');
  assert.equal(state.heap.length, 1); assert.equal(state.heap[0].value, 77);
  assert.deepEqual(state.unreachable, [state.heap[0].id]);
});
test('Compiler diagnostics retain source line numbers', () => {
  const result = compile('int main() {\n  int x = ;\n}');
  assert.equal(result.runnable, false); assert.ok(result.notes.some(note => note.line === 2));
});
test('Lobster reports null dereference as a crash and preserves its explanation', () => {
  const { state } = run('int main(){int* p=nullptr; *p=9;}', state => state.events.length > 0);
  assert.ok(state.events.some(event => event.kind === 'crash' && /null pointer/.test(event.message)));
});
test('Input blocking can be resumed and changes runtime allocation size', () => {
  const result = compile('#include <iostream>\nusing namespace std;\nint main(){int n=0; cin>>n; int* p=new int[n]; return 0;}');
  assert.equal(result.runnable, true);
  while (!result.sim.isBlockingUntilCin) advance(result.sim);
  result.sim.cinInput('4\n');
  while (!result.sim.atEnd) advance(result.sim);
  assert.equal(snapshot(result.sim).heap[0].count, 4);
});
test('Class members and static storage can be displayed without calling unsupported class getValue', () => {
  const { state } = run('struct Pair {int left; int right;}; int global=5; int main(){Pair p; p.left=2; p.right=3; return 0;}', state => state.frames[0]?.objects[0]?.children[1]?.value === 3);
  assert.deepEqual(state.frames[0].objects[0].children.map(object => object.value), [2,3]);
  assert.equal(state.statics.find(object => object.name === 'global').value, 5);
});
test('Library static objects have provenance separate from user globals', () => {
  const { state } = run('#include <iostream>\nint total=12; int main(){int local=3; return 0;}', state => state.frames[0]?.objects[0]?.value === 3);
  assert.deepEqual(state.statics.filter(object => object.library).map(object => object.name).sort(), ['cin', 'cout', 'endl']);
  const user = state.statics.filter(object => !object.library);
  assert.deepEqual(user.map(object => object.name), ['total']);
  assert.equal(user[0].value, 12);
});
test('User globals named like library helpers are not classified as library objects', () => {
  const { state } = run('int cout=9; int endl=4; int main(){int local=1; return 0;}', state => state.frames[0]?.objects[0]?.value === 1);
  assert.equal(state.statics.length, 2);
  assert.ok(state.statics.every(object => object.library === false));
});
test('Sandbox Step skips library-only setup but preserves the actual runtime objects', () => {
  const result = compile('#include <iostream>\nint main(){int local=3; cout << local; return 0;}');
  assert.equal(result.runnable, true);
  const state = meaningfulStep(result.sim);
  assert.equal(state.frames[0]?.name, 'main');
  assert.equal(state.statics.filter(object => object.library).length, 3);
});
test('Large dynamic allocation is rejected before creating array elements', () => {
  // A constant length is rejected while compiling; a run-time length when new runs.
  assert.throws(() => run('int main(){int* p=new int[100000000];}'), /array of 100,000,000 elements .* limited to 32 KiB/);
  assert.throws(() => run('int main(){int n=100000000; int* p=new int[n];}'), /Allocation is too large/);
});
test('One-past array pointer has no false connection to another object', () => {
  const { state } = run('int main(){int* neighbor=new int(7); int* array=new int[2]; int* end=array+2; return 0;}', state=>!!state.frames[0]?.objects.find(object=>object.name==='end'));
  const end = state.frames[0].objects.find(object=>object.name==='end');
  assert.equal(end.valid,true); assert.equal(end.onePast,true); assert.equal(end.target,null);
  assert.match(end.pointerState,/cannot dereference/);
});
test('An endless loop stops at an execution budget', () => {
  const result = compile('int main(){while(true){}}');
  assert.equal(result.runnable, true);
  assert.throws(() => { while (!result.sim.atEnd) advance(result.sim); }, /Execution limit/);
  assert.equal(result.sim.stepsTaken, LIMITS.steps);
});
test('Every input method rejects wrong actions, wrong targets, and out-of-order moves', () => {
  const step = lessons[0].steps[0];
  const base = { mode:'guided', ready:true, solved:false, choice:0, target:step.target, step };
  assert.equal(validateMove(base).accepted, true);
  for (const change of [{choice:1},{choice:null},{target:'heap'},{solved:true},{ready:false},{mode:'sandbox'}]) {
    assert.equal(validateMove({...base,...change}).accepted, false);
  }
});

// Cards show real values: a call's address argument and a pointer card's "at 0x…" come from the simulation.
test('Address arguments in call cards match what the new frame’s pointer parameter stores', () => {
  for (const lesson of lessons) {
    const prepared = prepareLesson(lesson);
    lesson.steps.forEach((step, i) => {
      const call = step.choices[0].match(/^\w+\((.*)\)$/);
      for (const literal of call?.[1].match(/0x[0-9a-f]+/g) || []) {
        const objects = prepared.checkpoints[i].frames.at(-1).objects;
        assert.ok(objects.some(object => object.kind === 'pointer' && object.value === Number(literal)),
          `${lesson.id} step ${i + 1}: ${literal} must be the address the called function's pointer receives`);
      }
    });
  }
});

test('Every pointer card names its target with that target’s simulated address', () => {
  for (const lesson of lessons) {
    const prepared = prepareLesson(lesson), book = new Map();
    const add = (name, address) => book.set(name, [...(book.get(name) || []), address]);
    for (const state of [prepared.initial, ...prepared.checkpoints]) {
      for (const object of state.frames.flatMap(frame => frame.objects)) {
        add(object.name, object.address);
        if (object.kind === 'array') object.children.forEach((child, index) => add(`${object.name}[${index}]`, child.address));
      }
      for (const object of state.heap) {
        const type = String(object.type).replace(/\s+/g, '');
        add(object.kind === 'array' || object.children.length ? `heap ${type}` : `heap ${type} (${object.value})`, object.address);
        if (object.kind === 'array') object.children.forEach((child, index) => add(`[${index}]`, child.address));
      }
    }
    for (const choice of lesson.steps.flatMap(step => step.choices)) {
      const card = choice.match(/^\w+ → (.+)$/);
      if (!card || card[1] === 'nullptr') continue;
      const [, name, address] = card[1].match(/^(.+) at (0x[0-9a-f]+)$/) || [];
      assert.ok(name, `${lesson.id}: "${choice}" must show the address it stores`);
      assert.ok(book.get(name)?.includes(Number(address)), `${lesson.id}: "${choice}" must match the simulated address of ${name}`);
    }
  }
});
