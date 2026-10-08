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
  const state = prepareLesson(lessons.find(lesson => lesson.id === 'lifetime')).checkpoints[3];
  assert.deepEqual(state.frames.map(frame => frame.name), ['main']);
  assert.equal(state.heap[0].value, 7);
  assert.equal(state.frames[0].objects[0].value, state.heap[0].address);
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
  assert.throws(() => run('int main(){int* p=new int[100000000];}'), /Allocation is too large/);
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
