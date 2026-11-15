import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkLeakFix, checkLeakLevel, referenceResult, runProgram } from '../src/leak-check.js';

const content = JSON.parse(readFileSync(new URL('../content/memory-leaks.json', import.meta.url), 'utf8'));
const exercise = id => content.exercises.find(item => item.id === id);
const score = exercise('score'), array = exercise('array');

test('content keeps the five exercises in their original order', () => {
  assert.deepEqual(content.exercises.map(item => item.id), ['array', 'function-pointer', 'record', 'score', 'two-allocations']);
  for (const item of content.exercises) {
    assert.equal(item.levelId, `memory-leaks-${item.id}`);
    for (const line of item.addedLines) assert.ok(item.solution.split('\n').includes(line), `${item.id}: ${line}`);
  }
});

for (const item of content.exercises) {
  test(`${item.id}: the starter leaks and the solution passes`, () => {
    const starter = checkLeakFix(item.code, item.solution);
    assert.equal(starter.status, 'leaked');
    assert.equal(starter.passed, false);
    assert.ok(starter.leaks.length > 0 && starter.leaks.every(leak => Number.isInteger(leak.line)));
    // Memory is shown at the end of main, while its pointers still exist; leaked objects are marked by ID.
    assert.ok(starter.state.frames.some(frame => frame.name === 'main'));
    for (const leak of starter.leaks) assert.ok(starter.state.heap.some(object => object.id === leak.id));
    const fixed = checkLeakFix(item.solution, item.solution);
    assert.deepEqual([fixed.status, fixed.passed, fixed.leaks], ['correct', true, []]);
    assert.equal(fixed.state.heap.length, 0);
    assert.equal(checkLeakLevel(item.code, item.solution).ok, true);
  });
}

test('leaks name their type and the line of their new', () => {
  assert.deepEqual(checkLeakFix(array.code, array.solution).leaks.map(({ type, size, line }) => ({ type, size, line })), [{ type: 'int[3]', size: 12, line: 2 }]);
  const two = checkLeakFix(exercise('two-allocations').code, exercise('two-allocations').solution);
  assert.deepEqual(two.leaks.map(leak => leak.line), [2, 3]);
  assert.match(two.message, /2 allocations are never freed: the int created on line 2, the int created on line 3/);
});

test('a double delete fails as a runtime error on its line', () => {
  const result = checkLeakFix(score.solution.replace('  delete score;', '  delete score;\n  delete score;'), score.solution);
  assert.equal(result.status, 'runtime_error');
  assert.equal(result.line, 5);
  assert.match(result.message, /already freed/);
});

test('delete on an array, and delete[] on one object, fail with the matching operator named', () => {
  const scalar = checkLeakFix(array.solution.replace('delete[] values', 'delete values'), array.solution);
  assert.equal(scalar.status, 'runtime_error');
  assert.match(scalar.message, /uses delete on an array\. Memory from new\[\] must be released with delete\[\]/);
  assert.match(checkLeakFix(score.solution.replace('delete score', 'delete[] score'), score.solution).message, /delete\[\] on a single object/);
});

test('deleting before the value is used, or returning something else, is a wrong result', () => {
  const early = checkLeakFix('int main() {\n  int* score = new int(42);\n  delete score;\n  int result = *score;\n  return result;\n}', score.solution);
  assert.equal(early.status, 'wrong_result');
  assert.match(early.message, /already freed or never set/);
  const other = checkLeakFix('int main() {\n  int* score = new int(42);\n  delete score;\n  return 7;\n}', score.solution);
  assert.equal(other.status, 'wrong_result');
  assert.match(other.message, /returns 7 instead of 42/);
});

test('compile errors report their line', () => {
  const result = checkLeakFix('int main() {\n  int* score = new int(42)\n  return 0;\n}', score.solution);
  assert.equal(result.status, 'compile_error');
  assert.match(result.message, /^The program does not compile\. Line 3/);
  assert.equal(result.state, null);
  assert.equal(checkLeakFix('x'.repeat(12_001), score.solution).status, 'compile_error');
});

test('runaway programs stop at the engine limits', () => {
  assert.match(checkLeakFix('int main() {\n  while (true) {}\n}', score.solution).message, /did not finish within 20,000 steps/);
  assert.match(checkLeakFix('int f() { return f(); }\nint main() {\n  return f();\n}', score.solution).message, /Call stack limit/);
});

test('main without return returns 0, as in C++', () => {
  assert.deepEqual(runProgram('int main() {\n  int x = 1;\n}').result, { returned: 0, returnedValid: true, output: '' });
});

test('level checks require a leaking starter and a passing solution', () => {
  assert.match(checkLeakLevel(score.solution, score.solution).problems[0], /already frees all of its memory/);
  assert.match(checkLeakLevel(score.code, score.code).problems[0], /solution still leaks/);
  assert.match(checkLeakLevel(score.code, 'int main() {').problems[0], /solution cannot run/);
  assert.match(checkLeakLevel('int main() {', score.solution).problems[0], /starter program must run and leak/);
  assert.throws(() => referenceResult(score.code), /still leaks/);
});

test('without a reference, a leak-free run is left for the server to verify', () => {
  const result = checkLeakFix(score.solution, null);
  assert.deepEqual([result.status, result.passed, result.unverified], ['correct', false, true]);
  assert.equal(checkLeakFix(score.code, null).status, 'leaked');
});
