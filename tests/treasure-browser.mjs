// Point the Way to Treasure in a real browser. Needs `npm run dev` running (MEMORY_MAPPER_URL to override),
// or `--portable` to check the single offline HTML file with its inlined artwork.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const portable = process.argv.includes('--portable');
const url = portable ? pathToFileURL(resolve('portable/C++ Puzzles.html')).href : (process.env.MEMORY_MAPPER_URL || 'http://127.0.0.1:4173');
// Addresses are shown in lowercase, like Memory Mapper, with the authored leading zeros.
const lower = item => ({ ...item, address: item.address.toLowerCase() });
const problems = JSON.parse(readFileSync('content/treasure.json', 'utf8')).problems.filter(problem => !problem.draft)
  .map(problem => ({ ...problem, map: lower(problem.map), chests: problem.chests.map(lower) }));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [], requests = [];
let alerted = false;

async function open(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, offline: portable });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => { alerted = true; dialog.dismiss(); });
  page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(url)) requests.push(request.url()); });
  await page.goto(`${url}#/login`);
  await page.locator('#auth-guest').click();
  await page.locator('#home-heading').waitFor();
  return page;
}
const imagesLoaded = page => page.waitForFunction(() => [...document.querySelectorAll('#treasure-view img, #treasure-help-dialog[open] img')]
  .filter(image => image.getClientRects().length).every(image => image.complete && image.naturalWidth > 0), null, { timeout: 8000 }).then(() => true, () => false);

try {
  const page = await open(1440, 900);
  assert.match(await page.locator('[data-game="treasure-map"]').textContent(), new RegExp(`0 of ${problems.length} exercises complete`));
  assert.ok(await page.locator('[data-game="treasure-map"] .game-thumb img').evaluate(image => image.complete && image.naturalWidth > 0), 'Home thumbnail loads');
  await page.getByRole('link', { name: 'Start Point the Way to Treasure' }).click();
  await page.locator('#treasure-help-dialog[open]').waitFor();
  assert.equal(await page.title(), 'Point the Way to Treasure · C++ pointers');
  assert.ok(await imagesLoaded(page), 'Tutorial slide loads');
  await page.locator('#treasure-slide-next').click();
  assert.equal(await page.locator('#treasure-slide-count').textContent(), '2 of 3');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#treasure-help-dialog[open]').count(), 0);
  assert.ok(await imagesLoaded(page), 'Scene, map, and chests load');

  const [first, second] = problems;
  const wrong = first.chests.find(chest => chest.id !== first.answer);
  const chestButton = id => page.getByRole('button', { name: `Chest ${id.replace(/\D/g, '')}` });
  assert.equal(await page.locator('#treasure-open').isDisabled(), true, 'Nothing to open before a chest is selected');
  assert.match(await page.locator('#treasure-prompt').textContent(), new RegExp(`stores the address ${first.map.address}`));
  assert.equal(first.map.address, '0x00500ba1');
  // Keyboard selection works like a click.
  await chestButton(wrong.id).focus();
  await page.keyboard.press('Enter');
  assert.equal(await chestButton(wrong.id).getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#treasure-selection').textContent(), new RegExp(`&${wrong.name} is ${wrong.address}`));
  const label = page.locator(`.treasure-spot:has([data-chest="${wrong.id}"]) .treasure-address`);
  assert.equal(await label.textContent(), `&${wrong.name}${wrong.address}`, 'The address is text next to the chest');
  assert.ok(parseFloat(await label.locator('code').last().evaluate(element => getComputedStyle(element).fontSize)) >= 14);
  await page.locator('#treasure-open').click();
  assert.match(await page.locator('#treasure-feedback').textContent(), new RegExp(`&${wrong.name} is ${wrong.address}, but map stores ${first.map.address}`));
  assert.equal(await page.locator('#treasure-feedback.error').count(), 1);
  assert.equal(await chestButton(wrong.id).getAttribute('aria-pressed'), 'false', 'A wrong answer clears the selection');
  assert.match(await page.locator('#treasure-progress-label').textContent(), new RegExp(`^0 of ${problems.length} complete`));

  await chestButton(first.answer).click();
  assert.equal(await page.locator('#treasure-feedback').textContent(), '', 'Selecting again clears the old message');
  await page.locator('#treasure-open').click();
  await page.locator('#treasure-solved').waitFor();
  assert.match(await page.locator('#treasure-solved').textContent(), /Correct/);
  assert.match(await page.locator('#treasure-progress-label').textContent(), new RegExp(`^1 of ${problems.length} complete`));
  assert.equal(await page.locator('[data-problem="0"].done').count(), 1, 'The rail marks the exercise done');
  assert.ok((await page.locator(`[data-chest="${first.answer}"] img`).getAttribute('src')).includes('chest-correct') || portable);
  assert.equal(await page.locator('#treasure-chests button:enabled').count(), 0, 'A solved exercise cannot be answered again');
  assert.equal(await page.locator('#treasure-open').textContent(), 'Next exercise');
  await page.locator('#treasure-open').click();
  assert.equal(await page.locator('#treasure-title').textContent(), 'Exercise 2');
  assert.match(await page.locator('#treasure-prompt').textContent(), new RegExp(second.map.address));
  assert.ok(await imagesLoaded(page), 'The next map loads');

  // Progress survives a reload, and How to play opens only on the first visit.
  await page.reload();
  await page.locator('#treasure-title').waitFor();
  assert.equal(await page.locator('#treasure-help-dialog[open]').count(), 0);
  assert.equal(await page.locator('#treasure-title').textContent(), 'Exercise 2', 'Reopening starts at the first unfinished exercise');
  await page.locator('#treasure-view .all-games').click();
  await page.locator('#home-heading').waitFor();
  assert.match(await page.locator('[data-game="treasure-map"]').textContent(), new RegExp(`1 of ${problems.length} exercises complete[\\s\\S]*Continue`));

  const narrow = await open(390, 844);
  await narrow.goto(`${url}#/treasure-map`);
  await narrow.locator('#treasure-help-dialog[open]').waitFor();
  await narrow.keyboard.press('Escape');
  await narrow.getByRole('button', { name: 'Chest 2' }).click();
  assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal scroll at 390px');
  const box = await narrow.locator('.treasure-spot:has([aria-pressed="true"]) .treasure-address').boundingBox();
  const scene = await narrow.locator('.treasure-scene').boundingBox();
  assert.ok(box.x >= scene.x && box.x + box.width <= scene.x + scene.width + 1, 'The address label stays inside the picture');

  assert.equal(alerted, false, 'No alert() dialogs');
  assert.deepEqual(errors, []);
  if (portable) assert.deepEqual(requests, [], 'The portable file makes no network requests');
  console.log(`Treasure journey passed (${portable ? 'portable' : url}).`);
} finally {
  await browser.close();
}
