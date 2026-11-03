import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateLevel, MAX_STEPS } from '../src/level-generator.js';
import { MISCONCEPTIONS } from '../src/feedback.js';
import { prepareLesson } from '../src/engine.js';
import { describePiece } from '../src/pieces.js';
import { applyEdits, cleanFileName, destinationName, levelProblems } from '../src/author.js';
import { createLocalLevelStore, publishableLesson } from '../src/level-store.js';
import { formatAddress, visibleObjects } from '../src/memory-view.js';

const { lessons } = JSON.parse(readFileSync(new URL('../content/puzzles.json', import.meta.url)));
const programs = {
  swap: 'void swap(int* a, int* b) {\n  int temp = *a;\n  *a = *b;\n  *b = temp;\n}\n\nint main() {\n  int x = 1;\n  int y = 2;\n  swap(&x, &y);\n  return 0;\n}',
  recursion: 'int fact(int n) {\n  if (n <= 1) {\n    return 1;\n  }\n  return n * fact(n - 1);\n}\n\nint main() {\n  int result = fact(3);\n  return 0;\n}',
  loop: 'int main() {\n  int total = 0;\n  int* data = new int[5];\n  for (int i = 0; i < 5; i++) {\n    data[i] = i * 2;\n    total = total + data[i];\n  }\n  delete[] data;\n  data = nullptr;\n  return 0;\n}',
  struct: 'struct Point {\n  int x;\n  int y;\n};\n\nint main() {\n  Point p;\n  p.x = 3;\n  Point* q = &p;\n  q->x = 9;\n  return 0;\n}',
  block: 'int main() {\n  int a = 1;\n  {\n    int b = 2;\n    int c = 3;\n    a = b + c;\n  }\n  a = 0;\n  return 0;\n}',
  types: "int main() {\n  double d = 1.5;\n  char c = 'a';\n  bool ok = true;\n  double* hd = new double(2.5);\n  *hd = 3.5;\n  delete hd;\n  hd = nullptr;\n  return 0;\n}",
  global: 'int counter = 0;\n\nvoid bump() {\n  counter = counter + 1;\n}\n\nint main() {\n  bump();\n  return 0;\n}',
  leak: 'int main() {\n  int* p = new int(1);\n  p = new int(2);\n  return 0;\n}'
};
const allSources = [...lessons.map(lesson => [lesson.id, lesson.source]), ...Object.entries(programs)];
const signature = step => `L${step.line} ${step.choices[0]} @ ${step.target}`;

// The hand-written lessons are the quality bar: pasting their code must reproduce every move.
for (const lesson of lessons) test(`Pasting the ${lesson.id} code reproduces its authored moves`, () => {
  const result = generateLevel(lesson.source, { title: lesson.title });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(result.lesson.steps.map(signature), lesson.steps.map(signature));
});

for (const [name, source] of allSources) test(`Generated ${name} level is playable and follows the card rules`, () => {
  const { ok, errors, lesson } = generateLevel(source, { title: name });
  assert.equal(ok, true, JSON.stringify(errors));
  const { checkpoints, initial } = prepareLesson(lesson);
  assert.equal(checkpoints.length, lesson.steps.length);
  lesson.steps.forEach((step, index) => {
    const where = `${name} step ${index} ${step.choices[0]}`;
    assert.equal(new Set(step.choices).size, step.choices.length, `${where}: duplicate cards`);
    assert.ok(step.choices.length >= 2, `${where}: needs a wrong card`);
    for (const label of step.choices) assert.notEqual(describePiece(label).title, 'Operation', `${where}: "${label}" has no card design`);
    for (let wrong = 1; wrong < step.choices.length; wrong++) {
      const text = step.errors[wrong];
      assert.ok(text, `${where}: wrong card ${wrong} has no message`);
      assert.ok(!text.includes(step.choices[0]), `${where}: message reveals the answer: ${text}`);
      assert.ok(!/undefined|null\b|\[object/.test(text), `${where}: unfilled message: ${text}`);
    }
    for (const text of [step.hint, step.explanation, step.targetError]) assert.ok(text && !/undefined|\[object/.test(text), `${where}: bad text "${text}"`);
    // A card's address must be a real address in the memory the student sees after the move.
    const pointer = step.choices[0].match(/ at (0x[0-9a-f]+)$/);
    if (pointer && !/freed|one past/.test(step.choices[0])) {
      const addresses = visibleObjects(checkpoints[index]).map(object => formatAddress(object.address));
      assert.ok(addresses.includes(pointer[1]), `${where}: ${pointer[1]} is not in memory`);
    }
    for (const label of step.choices) for (const address of label.match(/0x[0-9a-f]+/g) || []) assert.ok(parseInt(address, 16) >= 0x2710, `${where}: invented address ${address}`);
    // The destination must exist on screen before the move is made.
    const shown = index ? checkpoints[index - 1] : initial;
    if (step.target.startsWith('frame:')) assert.ok(shown.frames.some(frame => frame.name === step.target.slice(6)), `${where}: frame not on screen`);
  });
});

test('The same mistake gets the same standard message in any program', () => {
  const messageFor = (source, card) => {
    for (const step of generateLevel(source, { title: 't' }).lesson.steps) {
      const index = step.choices.indexOf(card);
      if (index > 0) return step.errors[index];
    }
    return null;
  };
  const first = messageFor('int main() {\n  int* a = new int(1);\n  delete a;\n  return 0;\n}', 'delete[] a');
  const second = messageFor('int helper() {\n  return 2;\n}\nint main() {\n  int v = helper();\n  int* a = new int(v);\n  delete a;\n  return 0;\n}', 'delete[] a');
  assert.ok(first); assert.equal(first, second);
});

test('Every standard message is used by some generated level', () => {
  const source = readFileSync(new URL('../src/level-generator.js', import.meta.url), 'utf8');
  for (const code of Object.keys(MISCONCEPTIONS)) assert.match(source, new RegExp(`'${code}'`), `${code} is never offered`);
});

test('Programs a level cannot model get an explanation the instructor can act on', () => {
  const failure = source => generateLevel(source, { title: 't' }).errors[0];
  assert.equal(failure('int main() {\n  int x = ;\n  return 0;\n}').line, 2);
  assert.match(failure('int helper() { return 1; }').message, /main\(\)/);
  assert.match(failure('#include <iostream>\nusing namespace std;\nint main() {\n  int x;\n  cin >> x;\n  return 0;\n}').message, /cin/);
  assert.match(failure('#include <string>\nusing namespace std;\nint main() {\n  string s = "a long enough string";\n  return 0;\n}').message, /std::string/);
  assert.match(failure('int main() {\n  int* p = nullptr;\n  *p = 3;\n  return 0;\n}').message, /error when it runs/);
  assert.match(failure('int main() {\n  int x = 0;\n  while (true) { x = x + 1; }\n  return 0;\n}').message, /never ends/);
});

test('Loop bookkeeping starts hidden, and an instructor can turn any step on', () => {
  const first = generateLevel(programs.loop, { title: 'loop' });
  assert.equal(first.ok, true);
  assert.ok(first.lesson.steps.every(step => !/^i\b/.test(step.choices[0])), 'loop counter is off by default');
  assert.ok(first.lesson.steps.filter(step => /^data\[/.test(step.choices[0])).length === 3, 'only the first iterations show');
  const counter = first.moves.find(move => move.card === 'i = 1');
  const shown = generateLevel(programs.loop, { title: 'loop' }, { hidden: { [counter.key]: false } });
  assert.ok(shown.lesson.steps.some(step => step.choices[0] === 'i = 1'));
});

test('Hiding a step that a later step needs is refused with a reason', () => {
  const source = 'int main() {\n  int x = 1;\n  x = 2;\n  return 0;\n}';
  const { moves } = generateLevel(source, { title: 't' });
  const result = generateLevel(source, { title: 't' }, { hidden: { [moves[0].key]: true } });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /earlier hidden step/);
});

test('Too many steps is refused rather than truncated', () => {
  const body = Array.from({ length: MAX_STEPS + 2 }, (_, index) => `  x = ${index + 2};`).join('\n');
  const source = `int main() {\n  int x = 1;\n${body}\n  return 0;\n}`;
  const result = generateLevel(source, { title: 't' });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /limit is 64/);
});

test('Instructor edits survive a rebuild and problems are reported in plain words', () => {
  const build = () => generateLevel(programs.leak, { title: 'leak' }).lesson;
  const lesson = build(), step = lesson.steps[0];
  const edits = { [step.key]: { hint: 'Custom hint', wrong: [{ label: 'new int(9)', message: 'Nine is not on this line.' }] } };
  assert.equal(applyEdits(lesson, edits), 0);
  assert.deepEqual(lesson.steps[0].choices, [step.choices[0], 'new int(9)']);
  assert.equal(lesson.steps[0].errors[1], 'Nine is not on this line.');
  assert.equal(lesson.steps[0].hint, 'Custom hint');
  assert.equal(applyEdits(build(), { 'gone:write:x = 1': { hint: 'old' } }), 1, 'an edit to a removed step is reported');
  assert.deepEqual(levelProblems({ title: 'ok', lesson: build() }), []);
  assert.match(levelProblems({ title: ' ', lesson: build() })[0], /title/);
  const broken = build(); broken.steps[0].errors[1] = ' ';
  assert.match(levelProblems({ title: 'ok', lesson: broken })[0], /no feedback message/);
  const repeated = build(); repeated.steps[0].choices[1] = repeated.steps[0].choices[0];
  assert.match(levelProblems({ title: 'ok', lesson: repeated }).join(), /same text/);
});

test('Saved levels contain only what the game needs, and only published ones are playable', async () => {
  const memory = new Map();
  const storage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
  const store = createLocalLevelStore(storage);
  const lesson = publishableLesson(generateLevel(programs.leak, { title: 'leak' }).lesson);
  assert.equal(lesson.steps[0].key, undefined); assert.equal(lesson.steps[0].codes, undefined);
  const draft = await store.save({ title: 'Leak', objective: '', lesson, authoring: { hidden: {}, edits: {} } });
  assert.equal(draft.status, 'draft');
  assert.deepEqual(await store.playable(), []);
  await store.publish(draft.id);
  const [playable] = await store.playable();
  assert.equal(playable.id, draft.id);
  prepareLesson(playable);
  await store.save({ id: draft.id, title: 'Leak 2', objective: '', lesson: { ...lesson, title: 'Changed' }, authoring: {} });
  assert.equal((await store.playable())[0].title, 'leak', 'a new draft does not change what students play');
  await store.retire(draft.id);
  assert.deepEqual(await store.playable(), []);
});

test('the editor names a destination the way the move uses it', () => {
  assert.equal(destinationName('frame:swap', 'declare'), 'New variable in swap()');
  assert.equal(destinationName('frame:swap', 'return'), 'swap() frame');
  assert.equal(destinationName('frame:main', 'scope'), 'main() frame');
  assert.equal(destinationName('heap'), 'New heap object');
});

test('a level keeps its file name, and a blank one falls back to main.cpp', () => {
  assert.equal(cleanFileName('  swap.cpp '), 'swap.cpp');
  assert.equal(cleanFileName('   '), 'main.cpp');
  assert.equal(cleanFileName(undefined), 'main.cpp');
  const saved = publishableLesson({ id: 'a', title: 'A', navTitle: 'A', objective: '', fileName: 'swap.cpp', source: 'int main() {}', steps: [] });
  assert.equal(saved.fileName, 'swap.cpp');
});
