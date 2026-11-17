/* @ts-self-types="./leak-check.d.ts" */
// Copied from src/leak-check.js by backend/scripts/sync-leak-check.mjs. Edit the original, then rerun npm run sync:leak-check.
// Memory Leak Fix-It grading. Runs a program in the same Lobster engine as the rest of the
// app and compares it with a reference fix. Pure: the browser worker and the backend grader
// (backend/supabase/functions/_shared/graders/leak-fix.ts) import this same file.
import { compile, advance, meaningfulStep, snapshot, LIMITS } from './engine.js';

/** Wall time for one check, all of its runs together; the step and object limits normally stop a run first. */
export const CHECK_MS = 1000;
const DEADLINE_EVERY = 64; // steps between clock reads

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
 * `leaks` are the heap objects still allocated after main returned; `allocations` lists the type
 * of every `new` in the order it ran (`int[3]` for new int[3], `int` for new int).
 */
export function runProgram(source, { deadline = Date.now() + CHECK_MS } = {}) {
  let compiled;
  try { compiled = compile(source); } catch (error) {
    // A declaration over the size limit stops the program as it starts, before any memory exists.
    if (error.limit) return { status: 'runtime_error', message: error.message, line: error.line ?? null, state: null, heapAddresses: [] };
    return { status: 'compile_error', message: error.message, notes: [] };
  }

  if (!compiled.runnable) {
    const errors = compiled.notes.filter(note => note.kind === 'error');
    const first = errors[0] ?? compiled.notes[0];
    const detail = first ? `${first.line ? `Line ${first.line}: ` : ''}${first.message}` : 'Check that it defines int main().';
    return { status: 'compile_error', message: `The program does not compile. ${detail}`, notes: compiled.notes };
  }
  const sim = compiled.sim;
  // Where each allocation was made, so a leak can point at its `new`.
  const allocatedOn = new Map(), allocations = [];
  const heap = sim.memory.heap, allocate = heap.allocateNewObject.bind(heap);
  heap.allocateNewObject = type => {
    const object = allocate(type);
    allocatedOn.set(object.objectId, { line: lineOf(sim), address: object.address });
    allocations.push(typeName(object.type.toString()));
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
      if (sim.stepsTaken % DEADLINE_EVERY === 0 && Date.now() > deadline) {
        failure = { line: lineOf(sim), message: 'The program took too long to run. Check for a loop that never ends.' };
      }
    }
  } catch (error) {
    failure = { line: error.line ?? lineOf(sim), message: sim.stepsTaken >= LIMITS.steps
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
  return { status: 'finished', leaks, allocations, state, heapAddresses, result: { returned: returned.isValid ? returned.rawValue : null, returnedValid: returned.isValid, output: sim.allOutput } };
}

/** Compiles a program and returns meaningful memory snapshots for the walkthrough. */
export function traceProgram(source) {
  let compiled;
  try { compiled = compile(source); } catch (error) {
    return { status: error.limit ? 'runtime_error' : 'compile_error', message: error.message, line: error.line ?? null, initial: null, steps: [] };
  }
  if (!compiled.runnable) {
    const first = compiled.notes.find(note => note.kind === 'error') ?? compiled.notes[0];
    return { status: 'compile_error', message: first ? `${first.line ? `Line ${first.line}: ` : ''}${first.message}` : 'Check that it defines int main().', initial: null, steps: [] };
  }
  const sim = compiled.sim, initial = snapshot(sim), steps = [];
  try {
    while (!sim.atEnd && !sim.isBlockingUntilCin) {
      const previousSteps = sim.stepsTaken;
      const state = meaningfulStep(sim);
      steps.push(state);
      if (state.events.some(event => ['undefined_behavior', 'crash', 'assertion_failure'].includes(event.kind))) break;
      if (state.steps <= previousSteps) break;
    }
  } catch (error) {
    return { status: 'runtime_error', message: error.message, line: snapshot(sim).line, initial, steps };
  }
  return { status: 'finished', initial, steps };
}

function describeLeaks(leaks) {
  const shown = leaks.slice(0, 3).map(leak => `the ${leak.type}${leak.line ? ` created on line ${leak.line}` : ''}`);
  const more = leaks.length > 3 ? `, and ${leaks.length - 3} more` : '';
  return `${shown.join(', ')}${more}`;
}

/** Result of running the reference fix; throws if the reference itself is not a passing program. */
export function referenceResult(reference, options) {
  const run = runProgram(reference, options);
  if (run.status !== 'finished' || run.leaks.length) throw new Error(run.status === 'finished' ? 'The reference fix still leaks memory.' : `The reference fix cannot run: ${run.message}`);
  return run.result;
}

/** The types the starter program allocates with new, one entry per allocation; throws if it cannot run. */
export function allocationProfile(starter, options) {
  const run = runProgram(starter, options);
  if (run.status !== 'finished') throw new Error(`The starter program cannot run: ${run.message}`);
  return run.allocations;
}

/** Allocations of the original that a run no longer makes, as a multiset difference of types. */
function missingAllocations(allocations, original) {
  const counts = new Map();
  for (const type of allocations) counts.set(type, (counts.get(type) ?? 0) + 1);
  return original.filter(type => {
    const left = counts.get(type) ?? 0;
    counts.set(type, left - 1);
    return left <= 0;
  });
}

function describeMissing(missing, subject, original) {
  if (missing.length === 1) return `${subject} no longer allocates the ${missing[0]} that ${original} creates.`;
  const shown = missing.slice(0, 3).map(type => `the ${type}`).join(', ');
  return `${subject} no longer makes ${missing.length} of the allocations that ${original} creates: ${shown}${missing.length > 3 ? `, and ${missing.length - 3} more` : ''}.`;
}

/**
 * Grades a student's program against a reference fix (a full program, or its precomputed
 * `referenceResult`) and the starter it was given (a program, or its `allocationProfile`).
 * Status is compile_error | runtime_error | leaked | removed_allocation | wrong_result | correct.
 * A fix must make at least the starter's allocations (the same types, as a multiset), free them all,
 * and keep main's result and output. With a null reference (a published level whose fix stays on
 * the server) the result is not compared, and a passing run is marked `unverified` for the server.
 * Without a starter, allocations are not compared.
 */
export function checkLeakFix(source, reference, starter = null) {
  const deadline = Date.now() + CHECK_MS;
  const expected = typeof reference === 'string' ? referenceResult(reference, { deadline }) : reference ?? null;
  const original = typeof starter === 'string' ? allocationProfile(starter, { deadline }) : starter ?? null;
  const run = runProgram(source, { deadline });
  const base = { leaks: [], result: null, state: run.state ?? null, heapAddresses: run.heapAddresses ?? [] };
  if (run.status !== 'finished') return { ...base, passed: false, status: run.status, message: run.message, line: run.line ?? null };
  const outcome = { ...base, leaks: run.leaks, result: run.result };
  if (run.leaks.length) {
    return { ...outcome, passed: false, status: 'leaked',
      message: `The program finishes, but ${plural(run.leaks.length, 'allocation')} ${run.leaks.length === 1 ? 'is' : 'are'} never freed: ${describeLeaks(run.leaks)}.` };
  }
  // Removing a `new` also removes its leak; the exercise is to free memory, not to stop using it.
  const missing = original ? missingAllocations(run.allocations, original) : [];
  if (missing.length) {
    return { ...outcome, passed: false, status: 'removed_allocation',
      message: `${describeMissing(missing, 'Your program', 'the original')} ${missing.length === 1 ? 'Keep the allocation and free it.' : 'Keep each allocation and free it.'}` };
  }
  if (!run.result.returnedValid) {
    return { ...outcome, passed: false, status: 'wrong_result', message: 'main returns a value read from memory that was already freed or never set. Save the value before deleting it.' };
  }
  if (expected === null) return { ...outcome, passed: false, unverified: true, status: 'correct', message: 'Every allocation is freed. The server checks that the result is unchanged.' };
  // The expected value and output are never shown: they would give away what the program should compute.
  if (run.result.returned !== expected.returned) {
    return { ...outcome, passed: false, status: 'wrong_result', message: `No memory leaks, but main returns ${run.result.returned}, a different value than the original program. A fix should only add cleanup.` };
  }
  if (run.result.output !== expected.output) {
    return { ...outcome, passed: false, status: 'wrong_result', message: 'No memory leaks, but the program prints different output than the original program. A fix should only add cleanup.' };
  }
  return { ...outcome, passed: true, status: 'correct', message: `Every allocation is freed, and main still returns ${run.result.returned}.` };
}

/** For level authors: the starter must leak, and the solution must pass while keeping the starter's allocations. */
export function checkLeakLevel(starter, solution) {
  const fixed = runProgram(solution);
  const problems = [];
  let solutionCheck = null, starterCheck = null;
  if (fixed.status !== 'finished') problems.push(`The solution cannot run. ${fixed.message}`);
  else if (fixed.leaks.length) problems.push(`The solution still leaks: ${describeLeaks(fixed.leaks)}.`);
  if (!problems.length) {
    const original = runProgram(starter);
    const profile = original.status === 'finished' ? original.allocations : null;
    solutionCheck = checkLeakFix(solution, fixed.result, profile);
    if (solutionCheck.status === 'removed_allocation') {
      problems.push(`${describeMissing(missingAllocations(fixed.allocations, profile), 'The solution', 'the starter')} A fix should only add cleanup.`);
    }
    starterCheck = checkLeakFix(starter, fixed.result, profile);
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
