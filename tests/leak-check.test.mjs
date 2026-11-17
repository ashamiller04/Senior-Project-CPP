import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allocationProfile, checkLeakFix, checkLeakLevel, referenceResult, runProgram, traceProgram } from '../src/leak-check.js';
import { compile, LIMITS } from '../src/engine.js';

const content = JSON.parse(readFileSync(new URL('../content/memory-leaks.json', import.meta.url), 'utf8'));
const exercise = id => content.exercises.find(item => item.id === id);
const score = exercise('score'), array = exercise('array');

test('content keeps the eight exercises in their order', () => {
  assert.deepEqual(content.exercises.map(item => item.id), ['array', 'function-pointer', 'record', 'score', 'two-allocations', 'returned-pointer', 'linked-nodes', 'pointer-array']);
  for (const item of content.exercises) {
    assert.equal(item.levelId, `memory-leaks-${item.id}`);
    for (const line of item.addedLines) assert.ok(item.solution.split('\n').includes(line), `${item.id}: ${line}`);
  }
});

for (const item of content.exercises) {
  test(`${item.id}: the starter leaks and the solution passes`, () => {
    const starter = checkLeakFix(item.code, item.solution, item.code);
    assert.equal(starter.status, 'leaked');
    assert.equal(starter.passed, false);
    assert.ok(starter.leaks.length > 0 && starter.leaks.every(leak => Number.isInteger(leak.line)));
    // Memory is shown at the end of main, while its pointers still exist; leaked objects are marked by ID.
    assert.ok(starter.state.frames.some(frame => frame.name === 'main'));
    for (const leak of starter.leaks) assert.ok(starter.state.heap.some(object => object.id === leak.id));
    const fixed = checkLeakFix(item.solution, item.solution, item.code);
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

test('a walkthrough completes after a mismatched delete and shows the leak', () => {
  const result = traceProgram(array.solution.replace('delete[] values', 'delete values'));
  assert.equal(result.status, 'finished');
  assert.equal(result.steps.at(-1).atEnd, true);
  assert.equal(result.steps.at(-1).heap.length, 1);
  assert.equal(result.steps.at(-1).events.at(-1).kind, 'undefined_behavior');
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
  const other = checkLeakFix('int main() {\n  int* score = new int(42);\n  delete score;\n  return 7;\n}', score.solution, score.code);
  assert.equal(other.status, 'wrong_result');
  // The student's own value is shown; the expected one is not.
  assert.equal(other.message, 'No memory leaks, but main returns 7, a different value than the original program. A fix should only add cleanup.');
  assert.doesNotMatch(other.message, /42/);
  const printed = checkLeakFix('#include <iostream>\nusing namespace std;\nint main() {\n  int* score = new int(42);\n  int result = *score;\n  delete score;\n  cout << result;\n  return result;\n}', score.solution, score.code);
  assert.equal(printed.message, 'No memory leaks, but the program prints different output than the original program. A fix should only add cleanup.');
});

test('a fix must keep every allocation the starter makes', () => {
  // Deleting the program's work also deletes its leak; that is not a fix.
  const fake = checkLeakFix('int main(){ return 15; }', array.solution, array.code);
  assert.deepEqual([fake.status, fake.passed], ['removed_allocation', false]);
  assert.equal(fake.message, 'Your program no longer allocates the int[3] that the original creates. Keep the allocation and free it.');
  assert.equal(checkLeakFix('int main(){ return 15; }', array.solution, null).status, 'correct', 'without a starter, allocations are not compared');
  // A stack array, or a single int in place of the array, does not keep the allocation.
  const stack = checkLeakFix('int main() {\n  int values[3];\n  values[0] = 4;\n  values[1] = 5;\n  values[2] = 6;\n  return values[0] + values[1] + values[2];\n}', array.solution, array.code);
  assert.equal(stack.status, 'removed_allocation');
  assert.equal(checkLeakFix('int main() {\n  int* one = new int(15);\n  int total = *one;\n  delete one;\n  return total;\n}', array.solution, array.code).status, 'removed_allocation');
  const record = exercise('record');
  assert.match(checkLeakFix('int main(){ return 9; }', record.solution, record.code).message, /no longer allocates the Record that the original creates/);
  const two = exercise('two-allocations');
  const one = checkLeakFix('int main() {\n  int* first = new int(8);\n  int sum = *first + 13;\n  delete first;\n  return sum;\n}', two.solution, two.code);
  assert.equal(one.message, 'Your program no longer allocates the int that the original creates. Keep the allocation and free it.');
  assert.equal(checkLeakFix('int main(){ return 21; }', two.solution, two.code).message,
    'Your program no longer makes 2 of the allocations that the original creates: the int, the int. Keep each allocation and free it.');
  // Extra allocations are fine when they are freed, and a precomputed profile works like the program.
  assert.deepEqual(allocationProfile(two.code), ['int', 'int']);
  assert.deepEqual(allocationProfile(array.code), ['int[3]']);
  const extra = 'int main() {\n  int* first = new int(8);\n  int* second = new int(13);\n  int* spare = new int(0);\n  int sum = *first + *second;\n  delete spare;\n  delete first;\n  delete second;\n  return sum;\n}';
  assert.equal(checkLeakFix(extra, two.solution, ['int', 'int']).status, 'correct');
  // A published level without its fix still compares allocations against the starter.
  assert.equal(checkLeakFix('int main(){ return 15; }', null, array.code).status, 'removed_allocation');
  assert.throws(() => allocationProfile('int main() {'), /starter program cannot run/);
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
  // A solution that drops one of the starter's allocations is rejected.
  const two = exercise('two-allocations');
  const dropped = 'int main() {\n  int* first = new int(8);\n  int sum = *first + 13;\n  delete first;\n  return sum;\n}';
  const level = checkLeakLevel(two.code, dropped);
  assert.equal(level.ok, false);
  assert.deepEqual(level.problems, ['The solution no longer allocates the int that the starter creates. A fix should only add cleanup.']);
  assert.equal(level.solution.status, 'removed_allocation');
});

test('without a reference, a leak-free run is left for the server to verify', () => {
  const result = checkLeakFix(score.solution, null);
  assert.deepEqual([result.status, result.passed, result.unverified], ['correct', false, true]);
  assert.equal(checkLeakFix(score.code, null).status, 'leaked');
});

// Hosted grading has about 256 MB and 2 s of CPU. Programs that would exhaust either stop with a
// runtime_error before Lobster allocates the memory. Bounds are loose so the tests do not flake.
const measured = source => {
  globalThis.gc?.();
  const heap = process.memoryUsage().heapUsed, started = performance.now();
  const result = checkLeakFix(source, score.solution, score.code);
  return { result, ms: performance.now() - started, grewMB: (process.memoryUsage().heapUsed - heap) / 1e6 };
};

test('objects over 32 KiB are rejected before their memory exists', () => {
  for (const source of ['int g[10000000];\nint main() { return 42; }', 'int main() {\n  int a[10000000];\n  return 42;\n}', 'int g[1000000];\nint main() { return 42; }']) {
    const { result, ms, grewMB } = measured(source);
    assert.equal(result.status, 'runtime_error', source);
    assert.match(result.message, /elements \([\d,]+ bytes\)\. Each object in this sandbox is limited to 32 KiB/);
    assert.ok(grewMB < 100, `${source}: heap grew ${grewMB.toFixed(0)} MB`);
    assert.ok(ms < 3000, `${source}: ${ms.toFixed(0)} ms`);
  }
  // Classes are checked when their storage is allocated, and run-time array lengths when new runs.
  assert.match(checkLeakFix('struct Big {\n  char a[30000];\n  char b[30000];\n};\nint main() {\n  Big big;\n  return 42;\n}', score.solution).message, /^Line 6 declares big, which needs 60,000 bytes/);
  assert.match(checkLeakFix('struct Big {\n  char a[30000];\n  char b[30000];\n};\nBig g;\nint main() { return 42; }', score.solution).message, /^Line 5 declares g, which needs 60,000 bytes/);
  assert.match(checkLeakFix('int main() {\n  int n = 10000000;\n  int* p = new int[n];\n  return 42;\n}', score.solution).message, /Allocation is too large/);
});

test('the program as a whole stays within its memory limits', () => {
  const many = Array.from({ length: 20 }, (_, i) => `int a${i}[4000];`).join('\n') + '\nint main() { return 42; }';
  assert.match(checkLeakFix(many, score.solution).message, /declares more than 65,536 array elements in total/);
  assert.match(checkLeakFix('char a[30000];\nchar b[30000];\nint main() { return 42; }', score.solution).message, /Global variables would use more than 32 KiB/);
  assert.match(checkLeakFix('int f(int n) {\n  char a[2000];\n  return n ? f(n - 1) : 0;\n}\nint main() {\n  return f(30);\n}', score.solution).message, /Local variables would use more than 32 KiB of stack memory/);
  // Lobster keeps freed objects reachable, so a loop of new and delete is bounded by objects created.
  const { result, ms, grewMB } = measured('int main() {\n  for (int i = 0; i < 100000; i++) {\n    char* p = new char[256];\n    delete[] p;\n  }\n  return 42;\n}');
  assert.equal(result.status, 'runtime_error');
  assert.match(result.message, /created more than 50,000 objects/);
  assert.ok(grewMB < 150 && ms < 3000, `${grewMB.toFixed(0)} MB, ${ms.toFixed(0)} ms`);
});

test('the live heap total is kept as allocations happen, not summed every step', () => {
  const { sim } = compile('int main() {\n  int* a = new int[4];\n  char* b = new char(1);\n  delete[] a;\n  return 0;\n}');
  const seen = new Set();
  while (!sim.atEnd) { sim.stepForward(); seen.add(sim.liveHeapBytes); }
  assert.ok(seen.has(16) && seen.has(17) && seen.has(1), [...seen].join());
  // Thousands of live allocations no longer make each step slower: the step limit stops this quickly.
  const { result, ms } = measured("int main() {\n  for (int i = 0; i < 100000; i++) {\n    new char('a');\n  }\n  return 42;\n}");
  assert.equal(result.status, 'runtime_error');
  assert.ok(ms < 1500, `${ms.toFixed(0)} ms`);
  assert.match(checkLeakFix('int main() {\n  for (int i = 0; i < 100; i++) {\n    new int[256];\n  }\n  return 42;\n}', score.solution).message, /Live heap limit reached/);
});

test('output over 64 KB stops the program', () => {
  const { result, ms, grewMB } = measured(`#include <iostream>\nusing namespace std;\nint main() {\n  while (true) {\n    cout << "${'x'.repeat(11000)}";\n  }\n}`);
  assert.equal(result.status, 'runtime_error');
  assert.equal(result.message, 'The program printed more than 64 KB of output. Check for a loop that prints without stopping.');
  assert.ok(grewMB < 150 && ms < 3000, `${grewMB.toFixed(0)} MB, ${ms.toFixed(0)} ms`);
  assert.equal(LIMITS.output, 65536);
});

test('a check stops at its wall-clock deadline', () => {
  // An already-passed deadline stops the run at the first clock read.
  const run = runProgram('int main() {\n  int x = 0;\n  while (true) { x = x + 1; }\n}', { deadline: Date.now() - 1 });
  assert.equal(run.status, 'runtime_error');
  assert.equal(run.message, 'The program took too long to run. Check for a loop that never ends.');
  assert.equal(runProgram('int main() {\n  return 3;\n}', { deadline: Date.now() - 1 }).status, 'finished', 'a short program never reads the clock');
});
