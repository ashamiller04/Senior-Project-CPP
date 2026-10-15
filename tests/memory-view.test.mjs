import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, snapshot, advance } from '../src/engine.js';
import { visibleObjects, storageRange, pointerDetails } from '../src/memory-view.js';
import { describePiece } from '../src/pieces.js';

function until(source, predicate) {
  const { sim, runnable } = compile(source);
  assert.equal(runnable, true);
  for (let step = 0; step < 1000 && !sim.atEnd; step++) {
    advance(sim);
    const state = snapshot(sim);
    if (predicate(state)) return state;
  }
  assert.fail('Expected execution state was not reached');
}

const copiedPointers = 'int main(){int* first=new int(5);int* copy=first;*copy=9;delete first;return 0;}';

test('Pointer inspection distinguishes pointer storage from its shared pointee', () => {
  const state = until(copiedPointers, state => state.heap[0]?.value === 9);
  const objects = visibleObjects(state);
  const first = objects.find(object => object.name === 'first');
  const copy = objects.find(object => object.name === 'copy');
  const details = pointerDetails(copy, objects);
  assert.notEqual(first.id, copy.id);
  assert.notEqual(first.address, copy.address);
  assert.equal(first.value, copy.value);
  assert.equal(details.storedAddress, state.heap[0].address);
  assert.equal(details.target.value, 9);
  assert.deepEqual(details.peers.map(peer => peer.name), ['first']);
});

test('A freed target cannot be reported as a dereferenceable object', () => {
  const state = until(copiedPointers, state => state.heap.length === 0 && state.frames[0]?.objects.some(object => object.name === 'copy' && object.initialized && !object.valid));
  const objects = visibleObjects(state);
  for (const name of ['first', 'copy']) {
    const details = pointerDetails(objects.find(object => object.name === name), objects);
    assert.equal(details.state, 'dangling or invalid');
    assert.equal(details.target, null);
    assert.deepEqual(details.peers, []);
    assert.ok(details.storedAddress > 0);
  }
});

test('Array ranges follow the simulated element layout', () => {
  const state = until('int main(){double* data=new double[2];delete[] data;return 0;}', state => state.heap[0]?.children.length === 2);
  const [first, second] = state.heap[0].children;
  assert.equal(second.address, first.address + first.size);
  const range = storageRange(first);
  assert.equal(range.end + 1, second.address);
  assert.equal(range.size, first.size);
  assert.ok(first.size > 4);
  assert.equal(storageRange(second).end, storageRange(state.heap[0]).end);
});

test('Allocation labels retain semantic routing independently of visible wording', () => {
  assert.equal(describePiece('new int(5)').title, 'Allocate integer');
  assert.equal(describePiece('new int[3]').title, 'Allocate array');
  assert.equal(describePiece('new int(5)').operation, 'allocate');
  assert.equal(describePiece('value = 5').operation, undefined);
});
