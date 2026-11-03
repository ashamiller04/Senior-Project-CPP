// The single-file demo has no accounts or server: level creation must still work from file://.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, offline: true });
page.setDefaultTimeout(12000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(pathToFileURL(resolve('portable/C++ Puzzles.html')).href);
  await page.locator('#signin-email').fill('instructor@ufl.edu');
  await page.locator('#signin-password').fill('preview-password');
  await page.locator('#signin-form .auth-submit').click();
  await page.locator('#home-create-level').click();
  await page.locator('#author-heading').waitFor();
  await page.locator('#author-title').fill('Portable level');
  await page.locator('#author-build').click();
  await page.locator('.author-steps').waitFor();
  assert.match(await page.locator('#author-storage').textContent(), /this browser only/);

  await page.locator('#author-play').click();
  await page.locator('#exit-preview').waitFor();
  await page.locator('[data-choice]').first().waitFor();
  assert.match(await page.locator('#title').textContent(), /Preview: Portable level/);
  await page.locator('#exit-preview').click();
  await page.locator('#author-heading').waitFor();

  await page.locator('#author-save').click();
  await page.locator('#author-notice.success').waitFor();
  await page.locator('#author-publish').click();
  await page.locator('#author-notice.success', { hasText: 'is live' }).waitFor();
  await page.locator('#author-exit').click();
  await page.getByRole('link', { name: 'Start Memory Mapper' }).click();
  await page.locator('#lesson-path .path-item').nth(15).waitFor();
  await page.reload();
  await page.locator('#lesson-path .path-item').nth(15).waitFor();
  assert.deepEqual(errors, []);
  console.log('Portable level creation passed: instructor sign-in, build, preview, save, publish, and survives a reload.');
} finally {
  await browser.close();
}
