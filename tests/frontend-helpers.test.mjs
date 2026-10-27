import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, snapshot, advance } from '../src/engine.js';
import { formatAddress, formatOffset, formatType, visibleObjects, objectLabels, pointerSummary, rememberStorage, valueText } from '../src/memory-view.js';
import { tokenize, highlightLines } from '../src/cpp-highlight.js';
import { createApiClient } from '../src/api.js';

function until(source, predicate, regions) {
  const { sim, runnable } = compile(source);
  assert.equal(runnable, true);
  for (let step = 0; step < 1000 && !sim.atEnd; step++) {
    advance(sim);
    const state = snapshot(sim);
    if (regions) rememberStorage(regions, state);
    if (predicate(state)) return state;
  }
  assert.fail('Expected execution state was not reached');
}

test('Addresses use one lowercase format that matches program output', () => {
  assert.equal(formatAddress(99996), '0x1869c');
  assert.equal(formatAddress(10000), '0x2710');
  assert.equal(formatAddress(0), '0x0');
  // An 8-byte pointer holding a negative raw value is shown as its bit pattern, not "0x-7d0".
  assert.equal(formatAddress(-2000), '0xfffffffffffff830');
  assert.equal(formatAddress(null), '—');
  assert.equal(formatAddress(1.5), '—');
  assert.equal(formatOffset(8), '0x8');
  assert.equal(formatType('int *'), 'int*');
  assert.equal(formatType('int [3]'), 'int[3]');
  const { sim } = compile('#include <iostream>\nusing namespace std;\nint main(){int x=1;int* p=new int(2);cout << &x << " " << p << endl;delete p;return 0;}');
  let state = snapshot(sim);
  while (!sim.atEnd && !state.heap.length) { advance(sim); state = snapshot(sim); }
  while (!sim.atEnd) advance(sim);
  const [stackAddress, heapAddress] = snapshot(sim).output.trim().split(' ');
  const objects = visibleObjects(state);
  assert.equal(formatAddress(objects.find(object => object.name === 'x').address), stackAddress);
  assert.equal(formatAddress(state.heap[0].address), heapAddress);
});

test('Heap array elements borrow the pointer name; stack arrays use their own', () => {
  const heap = until('int main(){int* scores=new int[3];scores[1]=4;delete[] scores;return 0;}', state => state.heap[0]?.children[1]?.value === 4);
  const { labels, via } = objectLabels(heap);
  const array = heap.heap[0];
  assert.deepEqual(array.children.map(child => labels.get(child.id)), ['scores[0]', 'scores[1]', 'scores[2]']);
  assert.equal(via.get(array.id), 'scores');
  array.children.forEach((child, index) => assert.equal(child.address, array.address + index * child.size));
  const local = until('int main(){int a[2]={1,2};int* p=a+1;*p=5;return 0;}', state => state.frames[0]?.objects[0]?.children?.[1]?.value === 5);
  const localLabels = objectLabels(local).labels;
  assert.deepEqual(local.frames[0].objects[0].children.map(child => localLabels.get(child.id)), ['a[0]', 'a[1]']);
  const objects = visibleObjects(local);
  const p = objects.find(object => object.name === 'p');
  assert.equal(pointerSummary(p, objects, localLabels).text, '→ a[1] (5)');
});

test('Unreferenced heap arrays keep bare indices', () => {
  const state = until('int main(){int* d=new int[2];d=nullptr;return 0;}', state => state.heap.length && state.frames[0]?.objects[0]?.value === 0);
  const { labels } = objectLabels(state);
  assert.deepEqual(state.heap[0].children.map(child => labels.get(child.id)), ['[0]', '[1]']);
});

test('Pointer summaries distinguish live, null, and freed targets', () => {
  const regions = new Map();
  const source = 'int main(){int* p=new int(7);int* q=p;delete p;p=nullptr;return 0;}';
  const live = until(source, state => state.frames[0]?.objects.some(object => object.name === 'q' && object.initialized), regions);
  let objects = visibleObjects(live);
  assert.equal(pointerSummary(objects.find(object => object.name === 'q'), objects, objectLabels(live).labels, regions).text, '→ heap int (7)');
  const freed = until(source, state => state.heap.length === 0 && state.frames[0]?.objects.find(object => object.name === 'p')?.value === 0, regions);
  objects = visibleObjects(freed);
  const labels = objectLabels(freed).labels;
  assert.equal(pointerSummary(objects.find(object => object.name === 'p'), objects, labels, regions).text, '→ nullptr');
  const dangling = pointerSummary(objects.find(object => object.name === 'q'), objects, labels, regions);
  assert.equal(dangling.state, 'dangling');
  assert.equal(dangling.text, 'dangling: freed');
  assert.equal(valueText(objects.find(object => object.name === 'q')), formatAddress(live.heap[0].address));
});

test('Tokenizer classifies C++ for display', () => {
  const kinds = source => tokenize(source).filter(([kind]) => kind !== 'space').map(([kind, text]) => `${kind}:${text}`);
  assert.deepEqual(kinds('int* p = new int(8); // note'), ['type:int', 'operator:*', 'identifier:p', 'operator:=', 'keyword:new', 'type:int', 'punctuation:(', 'number:8', 'punctuation:)', 'punctuation:;', 'comment:// note']);
  assert.deepEqual(kinds('#include <iostream>'), ['preprocessor:#include <iostream>']);
  assert.ok(kinds('cout << "a<b";').includes('string:"a<b"'));
  assert.ok(kinds('int* createNumber() {').includes('function:createNumber'));
  const lines = highlightLines('/* a\nb */ int x;', new Set(['x']));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /tok-comment/);
  assert.match(lines[1], /<mark class="code-reference tok-identifier">x<\/mark>/);
  assert.match(highlightLines('a < b')[0], /&lt;/);
});

test('API client is silent offline and reuses one submission ID across retries', async () => {
  const statuses = [];
  let calls = 0;
  const offline = createApiClient({ base: '', fetchImpl: () => { calls++; }, onStatus: status => statuses.push(status) });
  assert.equal(offline.online, false);
  assert.equal(await offline.recordMove({ lessonId: 'frames', levelVersion: 1, stepIndex: 0, choice: 'x', target: 'stack' }), null);
  assert.deepEqual(await offline.loadProgress(), []);
  assert.equal(calls, 0);
  assert.deepEqual(statuses, ['offline']);

  const requests = [];
  const responses = [{ ok: false, status: 503 }, Promise.reject(new TypeError('network')), { ok: true, status: 201, json: async () => ({ progress: { levelId: 'guided-frames', bestScore: 20 } }) }];
  const progress = [];
  const online = createApiClient({ base: 'http://api.test/game-api/', anonKey: 'anon', token: 'demo-student', retryDelays: [0, 0, 0], wait: async () => {},
    fetchImpl: async (url, init) => { requests.push({ url, init }); return responses.shift(); },
    onStatus: status => statuses.push(status), onProgress: items => progress.push(...items) });
  await online.recordMove({ lessonId: 'frames', levelVersion: 3, stepIndex: 2, choice: 'x = 5', target: 'frame:main' });
  assert.equal(requests.length, 3);
  const bodies = requests.map(request => JSON.parse(request.init.body));
  assert.equal(new Set(bodies.map(body => body.submissionId)).size, 1, 'Retries reuse the submission ID');
  assert.deepEqual(bodies[0], { submissionId: bodies[0].submissionId, gameId: 'memory-map', levelId: 'guided-frames', levelVersion: 3, answer: { stepIndex: 2, choice: 'x = 5', target: 'frame:main' } });
  assert.equal(requests[0].url, 'http://api.test/game-api/submissions');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer demo-student');
  assert.equal(requests[0].init.headers.apikey, 'anon');
  assert.equal(statuses.at(-1), 'saved');
  assert.equal(progress[0].bestScore, 20);

  responses.push({ ok: true, status: 201, json: async () => ({}) }, { ok: false, status: 422 });
  await online.recordMove({ lessonId: 'frames', levelVersion: 3, stepIndex: 3, choice: 'a', target: 'stack' });
  await online.recordMove({ lessonId: 'frames', levelVersion: 3, stepIndex: 3, choice: 'b', target: 'stack' });
  const [first, second] = requests.slice(-2).map(request => JSON.parse(request.init.body).submissionId);
  assert.notEqual(first, second, 'Each deliberate move gets a fresh ID');
  assert.equal(statuses.at(-1), 'failed', 'A rejected request is reported as not saved, without retrying');
  assert.equal(requests.length, 5);
});
