// Instructor journey in a real browser: paste code, build, play as a student, publish.
// Needs `npm run dev` running. With MEMORY_MAPPER_API set at build time the same run
// also proves levels reach the backend (see docs/instructor-levels.md).
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const url = process.env.MEMORY_MAPPER_URL || 'http://127.0.0.1:4173';
const shots = process.env.AUTHOR_SHOTS || 'test-results/author';
mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
page.setDefaultTimeout(12000);
const pageErrors = [];
let dialogFired = false;
page.on('pageerror', error => pageErrors.push(error.message));
page.on('dialog', dialog => { dialogFired = true; dialog.dismiss(); });

const SWAP = 'void swap(int* a, int* b) {\n  int temp = *a;\n  *a = *b;\n  *b = temp;\n}\n\nint main() {\n  int x = 1;\n  int y = 2;\n  swap(&x, &y);\n  return 0;\n}';
// A title and source written to break out of the page if anything renders them as HTML.
const HOSTILE = '<img src=x onerror=alert(1)>';

async function signIn(email) {
  await page.goto(`${url}/#/login`);
  await page.locator('#signin-email').fill(email);
  await page.locator('#signin-password').fill('preview-password');
  await page.locator('#signin-form .auth-submit').click();
  await page.locator('#home-heading').waitFor();
}
async function signOut() {
  await page.goto(`${url}/#/home`);
  await page.locator('#sign-out').click();
  await page.locator('#signin-email').waitFor();
}
// Plays every step of the loaded lesson by placing the correct card on its destination.
async function playThrough(steps) {
  for (const [index, step] of steps.entries()) {
    await page.locator(`#choices [data-choice="0"]`).waitFor();
    await page.locator('[data-choice="0"]').click();
    const exact = page.locator(`#memory [data-target="${step.target}"]`);
    await (await exact.count() ? exact.first() : page.locator(`#memory [data-drop-target="${step.target}"]`).first()).click();
    assert.equal(await page.locator('#next').isDisabled(), false, `Step ${index + 1} (${step.choices[0]} on ${step.target}) was not accepted: ${await page.locator('#feedback').textContent()}`);
    await page.locator('#next').click();
  }
  await page.locator('#completion').waitFor();
}

try {
  await signIn('student@ufl.edu');
  assert.equal(await page.locator('#home-create-level').isVisible(), false, 'Students are not offered the editor');
  await page.goto(`${url}/#/author`);
  await page.locator('#home-heading').waitFor();
  assert.equal(await page.locator('#author-view').isVisible(), false, 'Students cannot open the editor by URL');
  await signOut();

  await signIn('instructor@ufl.edu');
  await page.locator('#home-create-level').click();
  await page.locator('#author-heading').waitFor();

  // A compile error points at its line and blocks publishing.
  await page.locator('#author-source').fill('int main() {\n  int x = ;\n  return 0;\n}');
  await page.locator('#author-build').click();
  await page.locator('.author-message.error').waitFor();
  assert.match(await page.locator('.author-message.error').textContent(), /Line 2/);
  assert.equal(await page.locator('#author-publish').isDisabled(), true);

  // The only thing the instructor has to supply is the code and a title.
  await page.locator('#author-title').fill(`Swap ${HOSTILE}`);
  assert.equal(await page.locator('#author-file').inputValue(), 'main.cpp');
  await page.locator('#author-file').fill('swap.cpp');
  await page.locator('#author-source').fill(SWAP);
  await page.locator('#author-build').click();
  await page.locator('.author-steps').waitFor();
  assert.equal(await page.locator('.author-step').count(), 8);
  assert.match(await page.locator('.author-steps-heading h2').textContent(), /8 steps/);
  await page.screenshot({ path: `${shots}/1-built.png`, fullPage: true });

  // Edit one wrong card's message; it must reach the student.
  await page.locator('[data-expand]').first().click();
  await page.locator('.author-detail [data-wrong-message="0"]').fill('Instructor wrote this message.');
  const wrongCard = await page.locator('.author-detail [data-wrong-label="0"]').inputValue();
  await page.screenshot({ path: `${shots}/2-editing.png`, fullPage: true });

  // Play it as a student, in the real game.
  await page.locator('#author-play').click();
  await page.locator('#game-view').waitFor();
  await page.locator('#exit-preview').waitFor();
  await page.locator('[data-choice]').first().waitFor();
  assert.match(await page.locator('#title').textContent(), /Preview/);
  assert.equal(await page.locator('#code-title').textContent(), 'swap.cpp', 'A preview shows the file name the instructor chose');
  await page.locator(`[data-choice]`, { hasText: wrongCard.replace(/^x = /, '') }).first().waitFor();
  const wrongIndex = await page.locator('[data-choice]').evaluateAll((cards, label) => {
    const value = label.split(' = ')[1];
    return cards.find(card => card.dataset.choice !== '0' && card.textContent.includes(value))?.dataset.choice;
  }, wrongCard);
  await page.locator(`[data-choice="${wrongIndex}"]`).click();
  await page.locator('#memory [data-target="frame:main"]').first().click();
  assert.equal(await page.locator('#feedback').textContent(), 'Instructor wrote this message.');
  await page.screenshot({ path: `${shots}/3-student-feedback.png`, fullPage: true });
  const generated = await page.evaluate(async source => {
    const worker = new Worker('./worker.js', { type: 'module' });
    return new Promise(resolve => {
      worker.onmessage = ({ data }) => { worker.terminate(); resolve(data.result.lesson.steps); };
      worker.postMessage({ id: 1, command: 'generate', source, meta: { title: 'check' }, options: {} });
    });
  }, SWAP);
  await playThrough(generated);
  await page.screenshot({ path: `${shots}/4-student-complete.png`, fullPage: true });
  await page.locator('#exit-preview').click();
  await page.locator('#author-heading').waitFor();
  assert.equal(await page.locator('#author-title').inputValue(), `Swap ${HOSTILE}`, 'The editor keeps the level after a preview');
  assert.equal(await page.locator('#author-result .author-step').count(), 8);

  // Draft: saved, not visible to students. Published: visible.
  await page.locator('#author-save').click();
  await page.locator('#author-notice.success').waitFor();
  assert.equal(await page.locator('#author-levels .author-level').count(), 1);
  assert.match(await page.locator('#author-levels .author-level small').textContent(), /Draft/);
  await page.locator('#author-exit').click();
  await page.goto(`${url}/#/memory-mapper`);
  await page.locator('#lesson-path .path-item').first().waitFor();
  const before = await page.locator('#lesson-path .path-item').count();
  assert.equal(before, 15, 'A draft does not appear for students');

  await page.goto(`${url}/#/author`);
  await page.locator('#author-levels .author-level').first().click();
  await page.locator('.author-steps').waitFor();
  assert.equal(await page.locator('#author-file').inputValue(), 'swap.cpp', 'Reopening a level keeps its file name');
  await page.locator('#author-publish').click();
  await page.locator('#author-notice.success', { hasText: 'is live' }).waitFor();
  await page.locator('#author-levels small.status-published').waitFor();
  await page.screenshot({ path: `${shots}/5-published.png`, fullPage: true });

  await page.goto(`${url}/#/memory-mapper`);
  await page.reload();
  await page.locator('#lesson-path .path-item').nth(15).waitFor();
  assert.equal(await page.locator('#lesson-path .path-item').count(), 16, 'A published level appears after the built-in lessons');
  await page.locator('#lesson-path .path-item').nth(15).click();
  await page.locator('[data-choice]').first().waitFor();
  assert.equal(await page.locator('#exit-preview').isVisible(), false, 'A published level is not a preview');
  assert.equal(await page.locator('#code-title').textContent(), 'swap.cpp', 'Students see the file name the instructor chose');
  await playThrough(generated);
  assert.match(await page.locator('#saved-progress').textContent(), /1 of 16/);
  await page.screenshot({ path: `${shots}/6-published-level-played.png`, fullPage: true });
  await page.locator('#lesson-path .path-item').first().click();
  await page.locator('[data-choice]').first().waitFor();
  assert.equal(await page.locator('#code-title').textContent(), 'main.cpp', 'Built-in lessons keep main.cpp');
  await page.locator('#sandbox-tab').click();
  assert.equal(await page.locator('#code-title').textContent(), 'main.cpp');

  // With a backend, the level and the moves on it must really be there, not just in this browser.
  if (process.env.MEMORY_MAPPER_API) {
    const api = process.env.MEMORY_MAPPER_API;
    const levels = (await (await fetch(`${api}/games/memory-map/levels`)).json()).levels.filter(level => level.public_config.lesson);
    assert.equal(levels.length, 1, 'The published level is in the server catalog');
    assert.equal(levels[0].public_config.lesson.fileName, 'swap.cpp', 'The file name reaches the server');
    const progress = (await (await fetch(`${api}/progress?gameId=memory-map`, { headers: { Authorization: 'Bearer demo-instructor' } })).json()).progress;
    const row = progress.find(item => item.levelId === levels[0].id);
    assert.equal(row?.completed, true, 'Playing the level was graded and recorded by the server');
    assert.equal(row.bestScore, 100);
    console.log(`Backend confirmed: ${levels[0].id} v${levels[0].version}, ${row.attemptCount} recorded moves, completed.`);
  }

  // Nothing an instructor typed may run as markup.
  assert.equal(dialogFired, false, 'Instructor text ran as code');
  assert.equal(await page.locator('img[src="x"]').count(), 0, 'Instructor text became an element');

  // Unpublish removes it for students.
  await page.goto(`${url}/#/author`);
  await page.locator('#author-levels .author-level').first().click();
  await page.locator('.author-steps').waitFor();
  await page.locator('#author-retire').click();
  await page.locator('#author-notice.success', { hasText: 'Unpublished' }).waitFor();
  await page.goto(`${url}/#/memory-mapper`);
  await page.reload();
  await page.locator('#lesson-path .path-item').first().waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#lesson-path .path-item').count(), 15, 'An unpublished level is gone for students');

  // Phone width: no sideways page scroll in the editor.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${url}/#/author`);
  await page.locator('#author-heading').waitFor();
  await page.locator('#author-source').fill(SWAP);
  await page.locator('#author-build').click();
  await page.locator('.author-steps').waitFor();
  await page.locator('[data-expand]').first().click();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `The editor scrolls sideways by ${overflow}px on a phone`);
  await page.screenshot({ path: `${shots}/7-phone.png`, fullPage: true });

  assert.deepEqual(pageErrors, [], 'No uncaught page errors');
  console.log('Instructor journey passed: role gate, compile errors, build, edit, student preview, draft, publish, play, XSS, unpublish, phone width.');
} catch (error) {
  await page.screenshot({ path: `${shots}/failure.png`, fullPage: true }).catch(() => {});
  console.error('Page errors:', pageErrors);
  throw error;
} finally {
  await browser.close();
}
