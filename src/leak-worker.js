// Runs leak checks in the engine worker, one at a time. A check that runs too long is
// stopped by terminating the worker; the next check starts a fresh one.
import workerURL, { workerType } from './worker-url.js';

export function createLeakRunner({ timeout = 8000 } = {}) {
  let worker = null, sequence = 0, pending = null;
  function fail(error) {
    worker?.terminate(); worker = null;
    if (!pending) return;
    clearTimeout(pending.timer); pending.reject(error); pending = null;
  }
  function start() {
    worker = new Worker(workerURL, { type: workerType });
    worker.onmessage = ({ data }) => {
      if (!pending || data.id !== pending.id) return;
      const { resolve, reject, timer } = pending;
      clearTimeout(timer); pending = null;
      if (data.error) reject(new Error(data.error)); else resolve(data.result);
    };
    worker.onerror = event => { event.preventDefault(); fail(new Error('The C++ engine could not load. Reload the page and try again.')); };
  }
  return {
    /**
     * `command` is 'leak-check' (reference: a program, result, or null; starter: the program the
     * student was given, whose allocations a fix must keep), 'leak-trace', or 'leak-level'
     * (reference: the solution).
     */
    run(command, source, reference, starter = null) {
      if (pending) fail(new Error('Replaced by a newer check.'));
      if (!worker) start();
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        pending = { id, resolve, reject, timer: setTimeout(() => fail(new Error('The check took too long. Look for a loop that never ends.')), timeout) };
        worker.postMessage({ id, command, source, reference, starter });
      });
    }
  };
}
