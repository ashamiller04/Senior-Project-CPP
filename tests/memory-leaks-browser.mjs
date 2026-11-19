// Memory Leak Fix-It and its level editor tab in a real browser. Needs `npm run dev` running
// (MEMORY_MAPPER_URL to override), or `--portable` to check the single offline HTML file.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const portable = process.argv.includes('--portable');
const url = portable ? pathToFileURL(resolve('portable/C++ Puzzles.html')).href : (process.env.MEMORY_MAPPER_URL || 'http://127.0.0.1:4173');
const { exercises } = JSON.parse(readFileSync('content/memory-leaks.json', 'utf8'));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [], requests = [];

async function open(width, height, email) {
  const context = await browser.newContext({ viewport: { width, height }, offline: portable });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(url)) requests.push(request.url()); });
  await page.goto(`${url}#/login`);
  if (email) {
    await page.fill('#signin-email', email); await page.fill('#signin-password', 'password123');
    await page.locator('#signin-form [type="submit"]').click();
  } else await page.locator('#auth-guest').click();
  await page.locator('#home-heading').waitFor();
  return page;
}
const check = async page => { await page.locator('#leaks-check').click(); await page.locator('#leaks-check:enabled').waitFor(); };

try {
  const page = await open(1440, 900);
  assert.match(await page.locator('[data-game="memory-leaks"]').textContent(), new RegExp(`Memory Leak Fix-It[\\s\\S]*0 of ${exercises.length} exercises complete`));
  await page.getByRole('link', { name: 'Start Memory Leak Fix-It' }).click();
  await page.locator('#leaks-view:not([hidden])').waitFor();
  assert.equal(await page.title(), 'Memory Leak Fix-It · C++ dynamic memory');
  const [array, second] = exercises;
  assert.equal(await page.locator('#leaks-title').textContent(), array.title);
  assert.equal(await page.locator('#leaks-prompt').textContent(), array.prompt);
  assert.equal(await page.inputValue('#leaks-source'), array.code);
  assert.equal(await page.locator('#leaks-check').textContent(), 'Check fix');
  assert.equal(await page.locator('#leaks-show-fix').isVisible(), false, 'The fix is not offered before a check');

  // The walkthrough advances through meaningful engine snapshots and highlights the current line.
  await page.locator('#leaks-trace-step').click();
  await page.locator('#leaks-memory-status').filter({ hasText: /^Step 1 of / }).waitFor();
  assert.equal(await page.locator('#leaks-mark:not([hidden])').count(), 1);
  await page.locator('#leaks-trace-back').click();
  assert.match(await page.locator('#leaks-memory-status').textContent(), /^Step 0 of /);
  await page.locator('#leaks-trace-run').click();
  assert.equal(await page.locator('#leaks-trace-reset').isDisabled(), false);
  await page.locator('#leaks-trace-reset').click();

  // The starter leaks: the message names the allocation, and memory marks it.
  await check(page);
  assert.match(await page.locator('#leaks-feedback.error').textContent(), /1 allocation is never freed: the int\[3\] created on line 2/);
  assert.equal(await page.locator('#leaks-memory .heap-allocation.leaked').count(), 1);
  assert.equal(await page.locator('#leaks-memory .leak-label').textContent(), 'Leaked');
  assert.equal(await page.locator('#leaks-memory-status').textContent(), 'End of main');
  assert.equal(await page.locator('#leaks-memory .frame-name code').textContent(), 'main()', 'Memory is shown before main\'s variables are destroyed');
  assert.ok(await page.locator('#leaks-connections .connection-line').count() >= 1, 'The pointer has an arrow');
  assert.equal(await page.locator('#leaks-mark.error').isVisible(), true, 'The line of the new is marked');
  assert.equal(await page.locator('#leaks-fix').isVisible(), false);

  // A possible fix only on request, with the added line highlighted.
  await page.locator('#leaks-show-fix').click();
  assert.equal(await page.locator('#leaks-fix').isVisible(), true);
  assert.deepEqual(await page.locator('#leaks-fix .code-line.added code').allTextContents(), array.addedLines);

  // delete instead of delete[] is a runtime error that names the right operator.
  await page.fill('#leaks-source', array.solution.replace('delete[] values', 'delete values'));
  await check(page);
  assert.match(await page.locator('#leaks-feedback').textContent(), /uses delete on an array\. Memory from new\[\] must be released with delete\[\]/);
  assert.match(await page.locator('#leaks-memory-status').textContent(), /^Stopped at line 7/);
  await page.locator('#leaks-trace-step').click();
  await page.locator('#leaks-trace-run').click();
  assert.equal(await page.locator('#leaks-memory-status').textContent(), 'Program finished');
  assert.equal(await page.locator('#leaks-memory .heap-allocation').count(), 1);

  // Reset restores the starter; the real fix passes and frees the heap.
  await page.locator('#leaks-reset').click();
  assert.equal(await page.inputValue('#leaks-source'), array.code);
  assert.equal(await page.locator('#leaks-feedback').textContent(), '');
  await page.fill('#leaks-source', array.solution);
  await check(page);
  assert.match(await page.locator('#leaks-solved').textContent(), /Correct.*Every allocation is freed, and main still returns 15\./);
  assert.match(await page.locator('#leaks-memory .heap-region').textContent(), /No heap memory in use/);
  assert.match(await page.locator('#leaks-memory .pointer-target-label').textContent(), /dangling: freed/);
  await page.locator('#leaks-trace-step').click();
  await page.locator('#leaks-memory-status').filter({ hasText: /^Step 1 of / }).waitFor();
  assert.equal(await page.locator('#leaks-mark:not([hidden])').count(), 1, 'Accepted solutions still highlight walkthrough lines');
  assert.equal(await page.locator('#leaks-progress-label').textContent(), `1 of ${exercises.length} complete`);
  assert.equal(await page.locator('[data-exercise="0"].done').count(), 1);
  assert.equal(await page.locator('#leaks-check').textContent(), 'Next exercise');
  await page.locator('#leaks-check').click();
  assert.equal(await page.locator('#leaks-title').textContent(), second.title);

  // Saving the result before deleting still has to keep main's value.
  await page.fill('#leaks-source', second.code.replace('  int result = *count;', '  delete count;\n  int result = 0;'));
  await check(page);
  // The student's value is shown, never the expected one.
  const wrong = await page.locator('#leaks-feedback').textContent();
  assert.match(wrong, /main returns 0, a different value than the original program\. A fix should only add cleanup\./);
  assert.doesNotMatch(wrong, /\b5\b/);

  // Removing the allocation removes the leak too, but it is not a fix.
  await page.fill('#leaks-source', 'int main() {\n  return 5;\n}');
  await check(page);
  assert.equal(await page.locator('#leaks-feedback').textContent(), 'Your program no longer allocates the int that the original creates. Keep the allocation and free it.');

  // Progress survives a reload, per account.
  await page.reload();
  await page.locator('#leaks-title').waitFor();
  assert.equal(await page.locator('#leaks-title').textContent(), second.title, 'Reopening starts at the first unfinished exercise');
  await page.locator('#leaks-view .all-games').click();
  assert.match(await page.locator('[data-game="memory-leaks"]').textContent(), new RegExp(`1 of ${exercises.length} exercises complete[\\s\\S]*Continue`));

  const narrow = await open(390, 844);
  await narrow.goto(`${url}#/memory-leaks`);
  await narrow.locator('#leaks-title').waitFor();
  await check(narrow);
  assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal scroll at 390px');

  // The level editor's leak tab: check, save, publish, then play the level.
  const author = await open(1440, 900, 'instructor@ufl.edu');
  await author.goto(`${url}#/author`);
  await author.locator('#author-main:not([hidden])').waitFor();
  await author.locator('[data-author-game="memory-leaks"]').click();
  assert.equal(await author.locator('#author-main').isHidden(), true);
  assert.equal(await author.locator('#leak-publish').isDisabled(), true, 'Nothing is published before a check');
  await author.fill('#leak-title', 'Lost total');
  await author.fill('#leak-prompt', 'Free the heap value before main returns.');
  await author.fill('#leak-solution', await author.inputValue('#leak-starter'));
  await author.locator('#leak-check').click();
  await author.locator('#leak-check:enabled').waitFor();
  assert.match(await author.locator('#leak-result-body').textContent(), /The solution still leaks/);
  assert.equal(await author.locator('#leak-publish').isDisabled(), true);
  await author.fill('#leak-solution', 'int main() {\n  int* count = new int(3);\n  int result = *count + 1;\n  delete count;\n  return result;\n}');
  await author.locator('#leak-check').click();
  await author.locator('#leak-result-body .author-correct').waitFor();
  assert.match(await author.locator('#leak-result-body').textContent(), /Leaks 1 allocation when main returns:[\s\S]*int created on line 2/);
  assert.equal(await author.locator('#leak-check').getAttribute('class'), 'secondary', 'Publish is the one primary action once checked');
  await author.locator('#leak-publish').click();
  await author.locator('#leak-notice.success').waitFor();
  assert.match(await author.locator('#leak-levels').textContent(), /Lost total[\s\S]*Live/);
  await author.locator('[data-author-game="memory-map"]').click();
  assert.doesNotMatch(await author.locator('#author-levels').textContent(), /Lost total/, 'Each game lists its own levels');
  await author.locator('[data-author-game="memory-leaks"]').click();
  await author.locator('#leak-play').click();
  await author.locator('#leaks-view:not([hidden])').waitFor();
  assert.equal(await author.locator('#leaks-title').textContent(), 'Preview: Lost total');
  await check(author);
  assert.equal(await author.locator('#leaks-feedback.error').count(), 1);
  await author.locator('#leaks-exit-preview').click();
  await author.locator('#leak-author-main:not([hidden])').waitFor();
  await author.goto(`${url}#/memory-leaks`);
  await author.locator('[data-exercise="5"]').waitFor();
  assert.match(await author.locator('[data-exercise="8"]').textContent(), /Lost total/, 'The published level follows the built-in exercises');

  assert.deepEqual(errors, []);
  if (portable) assert.deepEqual(requests, [], 'The portable file makes no network requests');
  console.log(`Memory Leak Fix-It journey passed (${portable ? 'portable' : url}).`);
} finally {
  await browser.close();
}
