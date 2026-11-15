/* @ts-self-types="./leak-check.d.ts" */
// Copied from src/leak-check.js by backend/scripts/sync-leak-check.mjs. Edit the original, then rerun npm run sync:leak-check.
// Memory Leak Fix-It grading. Runs a program in the same Lobster engine as the rest of the
// app and compares it with a reference fix. Pure: the browser worker and the backend grader
// (backend/supabase/functions/_shared/graders/leak-fix.ts) import this same file.
import { compile, advance, snapshot, LIMITS } from './engine.js';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const lineOf = sim => {
  const ref = sim.execStack.at(-1)?.model?.sourceReference;
  return ref?.sourceFile?.name === 'main.cpp' ? ref.line : null;
};
const at = line => line ? `Line ${line}` : 'The program';
const typeName = type => String(type ?? '').replace(/\s+(?=[*&[])/g, '');

function runtimeMessage(event, line, arrayDelete) {
  const where = at(line);
  if (event.message === 'Double free') return `${where} deletes memory that was already freed. Delete each allocation exactly once.`;
  if (event.message === 'Invalid use of regular delete on array' || (event.message === 'Invalid delete' && arrayDelete)) {
    return `${where} uses delete on an array. Memory from new[] must be released with delete[].`;
  }
  if (event.message === 'Invalid use of array delete[] on non-array') return `${where} uses delete[] on a single object. Memory from new without brackets must be released with delete.`;
  if (event.message === 'Invalid delete') return `${where} deletes an address that did not come from new.`;
  if (event.kind === 'assertion_failure') return event.message;
  return `${where} stops the program: ${event.message.replace(/^Ow! /, '')}`;
}

/**
 * Runs one program to the end of main. Never throws for student mistakes.
 * `state` is memory just before main's local variables are destroyed (or where it stopped);
 * `leaks` are the heap objects still allocated after main returned.
 */
export function runProgram(source) {
  let compiled;
  try { compiled = compile(source); } catch (error) { return { status: 'compile_error', message: error.message, notes: [] }; }
  if (!compiled.runnable) {
    const errors = compiled.notes.filter(note => note.kind === 'error');
    const first = errors[0] ?? compiled.notes[0];
    const detail = first ? `${first.line ? `Line ${first.line}: ` : ''}${first.message}` : 'Check that it defines int main().';
    return { status: 'compile_error', message: `The program does not compile. ${detail}`, notes: compiled.notes };
  }
  const sim = compiled.sim;
  // Where each allocation was made, so a leak can point at its `new`.
  const allocatedOn = new Map();
  const heap = sim.memory.heap, allocate = heap.allocateNewObject.bind(heap);
  heap.allocateNewObject = type => {
    const object = allocate(type);
    allocatedOn.set(object.objectId, { line: lineOf(sim), address: object.address });
    return object;
  };
  let failure = null;
  const record = sim.eventOccurred.bind(sim);
  sim.eventOccurred = (kind, message, ...rest) => {
    record(kind, message, ...rest);
    if (failure || !['undefined_behavior', 'crash', 'assertion_failure'].includes(kind)) return;
    // Lobster reports `delete` on an array as an invalid delete of its first element.
    const address = sim.execStack.at(-1)?.operand?.evalResult?.rawValue;
    const arrayDelete = Object.values(heap.objectMap).some(object => object.isAlive && object.type.isBoundedArrayType() && object.address === address);
    failure = { line: lineOf(sim), message: runtimeMessage({ kind, message }, lineOf(sim), arrayDelete) };
  };
  let mainEnd = null;
  try {
    while (!sim.atEnd && !failure) {
      if (sim.isBlockingUntilCin) { failure = { line: lineOf(sim), message: 'This program waits for keyboard input. Exercises run without typing, so remove cin.' }; break; }
      if (!mainEnd && sim.atEndOfMain()) mainEnd = snapshot(sim);
      advance(sim);
    }
  } catch (error) {
    failure = { line: lineOf(sim), message: sim.stepsTaken >= LIMITS.steps
      ? `The program did not finish within ${LIMITS.steps.toLocaleString('en-US')} steps. Check for a loop that never ends.` : error.message };
  }
  // Lets the diagram say a pointer is dangling because its target was freed.
  const heapAddresses = [...new Set([...allocatedOn.values()].map(item => item.address))];
  if (failure) return { status: 'runtime_error', message: failure.message, line: failure.line, state: snapshot(sim), heapAddresses };
  const leaks = Object.values(heap.objectMap).filter(object => object.isAlive).sort((a, b) => a.objectId - b.objectId)
    .map(object => ({ id: String(object.objectId), type: typeName(object.type.toString()), size: object.size, line: allocatedOn.get(object.objectId)?.line ?? null }));
  // Lobster leaves main's return object unset when main ends without `return`; C++ defines that as 0.
  const returnObject = sim.mainReturnObject, returned = returnObject.isAlive ? returnObject.getValue() : { isValid: true, rawValue: 0 };
  const state = mainEnd ?? snapshot(sim);
  return { status: 'finished', leaks, state, heapAddresses, result: { returned: returned.isValid ? returned.rawValue : null, returnedValid: returned.isValid, output: sim.allOutput } };
}

function describeLeaks(leaks) {
  const shown = leaks.slice(0, 3).map(leak => `the ${leak.type}${leak.line ? ` created on line ${leak.line}` : ''}`);
  const more = leaks.length > 3 ? `, and ${leaks.length - 3} more` : '';
  return `${shown.join(', ')}${more}`;
}

/** Result of running the reference fix; throws if the reference itself is not a passing program. */
export function referenceResult(reference) {
  const run = runProgram(reference);
  if (run.status !== 'finished' || run.leaks.length) throw new Error(run.status === 'finished' ? 'The reference fix still leaks memory.' : `The reference fix cannot run: ${run.message}`);
  return run.result;
}

/**
 * Grades a student's program against a reference fix (a full program, or its precomputed
 * `referenceResult`). Status is compile_error | runtime_error | leaked | wrong_result | correct.
 * With a null reference (a published level whose fix stays on the server) the result is not
 * compared, and a leak-free run is marked `unverified` for the server to decide.
 */
export function checkLeakFix(source, reference) {
  const expected = typeof reference === 'string' ? referenceResult(reference) : reference ?? null;
  const run = runProgram(source);
  const base = { leaks: [], result: null, state: run.state ?? null, heapAddresses: run.heapAddresses ?? [] };
  if (run.status !== 'finished') return { ...base, passed: false, status: run.status, message: run.message, line: run.line ?? null };
  const outcome = { ...base, leaks: run.leaks, result: run.result };
  if (run.leaks.length) {
    return { ...outcome, passed: false, status: 'leaked',
      message: `The program finishes, but ${plural(run.leaks.length, 'allocation')} ${run.leaks.length === 1 ? 'is' : 'are'} never freed: ${describeLeaks(run.leaks)}.` };
  }
  if (!run.result.returnedValid) {
    return { ...outcome, passed: false, status: 'wrong_result', message: 'main returns a value read from memory that was already freed or never set. Save the value before deleting it.' };
  }
  if (expected === null) return { ...outcome, passed: false, unverified: true, status: 'correct', message: 'Every allocation is freed. The server checks that the result is unchanged.' };
  if (run.result.returned !== expected.returned) {
    return { ...outcome, passed: false, status: 'wrong_result', message: `No memory leaks, but main now returns ${run.result.returned} instead of ${expected.returned}. The fix should not change what the program computes.` };
  }
  if (run.result.output !== expected.output) {
    return { ...outcome, passed: false, status: 'wrong_result', message: 'No memory leaks, but the program prints different output than before. The fix should not change what the program prints.' };
  }
  return { ...outcome, passed: true, status: 'correct', message: `Every allocation is freed, and main still returns ${run.result.returned}.` };
}

/** For level authors: the starter must leak and the solution must pass. `problems` is empty when both hold. */
export function checkLeakLevel(starter, solution) {
  const fixed = runProgram(solution);
  const problems = [];
  let solutionCheck = null, starterCheck = null;
  if (fixed.status !== 'finished') problems.push(`The solution cannot run. ${fixed.message}`);
  else if (fixed.leaks.length) problems.push(`The solution still leaks: ${describeLeaks(fixed.leaks)}.`);
  if (!problems.length) {
    solutionCheck = checkLeakFix(solution, fixed.result);
    starterCheck = checkLeakFix(starter, fixed.result);
    if (starterCheck.status !== 'leaked') {
      problems.push(starterCheck.status === 'correct' ? 'The starter program already frees all of its memory. It needs a leak to fix.'
        : starterCheck.status === 'wrong_result' ? 'The starter program frees all of its memory. It needs a leak to fix.'
          : `The starter program must run and leak. ${starterCheck.message}`);
    }
  } else {
    solutionCheck = { passed: false, status: fixed.status === 'finished' ? 'leaked' : fixed.status, message: problems[0], leaks: fixed.leaks ?? [], state: fixed.state ?? null, result: fixed.result ?? null };
  }
  return { ok: !problems.length, problems, starter: starterCheck, solution: solutionCheck };
}
