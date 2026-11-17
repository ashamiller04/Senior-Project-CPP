import { compile, snapshot, meaningfulStep, advance, prepareLesson } from './engine.js';
import { generateLevel } from './level-generator.js';
import { checkLeakFix, checkLeakLevel, traceProgram } from './leak-check.js';

let simulation = null;
self.onmessage = ({ data }) => {
  const { id, command, source, lesson, text, meta, options, reference, starter } = data;
  try {
    let result;
    if (command === 'lesson') result = prepareLesson(lesson);
    else if (command === 'generate') result = generateLevel(source, meta, options);
    else if (command === 'leak-check') result = checkLeakFix(source, reference, starter);
    else if (command === 'leak-trace') result = traceProgram(source);
    else if (command === 'leak-level') result = checkLeakLevel(source, reference);
    else if (command === 'compile') {
      simulation = null;
      const compiled = compile(source);
      simulation = compiled.sim;
      result = { runnable: compiled.runnable, notes: compiled.notes, state: simulation ? snapshot(simulation) : null };
    } else {
      if (!simulation) throw new Error('Compile the source before running it.');
      if (command === 'step') result = { state: meaningfulStep(simulation) };
      else if (command === 'run') {
        // Small chunks let the UI cancel a run between worker messages.
        for (let i = 0; i < 200 && !simulation.atEnd && !simulation.isBlockingUntilCin; i++) {
          advance(simulation);
          if (simulation.eventsOccurred.undefined_behavior.length || simulation.eventsOccurred.crash.length || simulation.eventsOccurred.assertion_failure.length) break;
        }
        result = { state: snapshot(simulation) };
      } else if (command === 'input') {
        simulation.cinInput(`${text}\n`);
        result = { state: snapshot(simulation) };
      } else throw new Error('Unknown engine command.');
    }
    self.postMessage({ id, result });
  } catch (error) {
    let state = null;
    try { if (simulation) state = snapshot(simulation); } catch { /* A failed state must not hide the diagnostic. */ }
    self.postMessage({ id, error: error.message, state });
  }
};
