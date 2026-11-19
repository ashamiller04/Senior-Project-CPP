import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { prepareLesson, compile, snapshot, advance } from '../src/engine.js';
import { visibleObjects, formatAddress } from '../src/memory-view.js';

// Home-card counts come from the content files, so adding an exercise doesn't break this test.
const leakCount = JSON.parse(readFileSync('content/memory-leaks.json', 'utf8')).exercises.length;
const treasureCount = JSON.parse(readFileSync('content/treasure.json', 'utf8')).problems.filter(problem => !problem.draft).length;
const portable = process.argv.includes('--portable');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport:{width:1440,height:1000}, offline: portable });
page.setDefaultTimeout(12000);
const errors = [];
const networkRequests = [];
page.on('request', request => { if (/^https?:/.test(request.url())) networkRequests.push(request.url()); });
page.on('pageerror', error => errors.push(error.message));
const lessons = JSON.parse(readFileSync('content/puzzles.json')).lessons;
const preparedLessons = lessons.map(prepareLesson);
// Lesson-specific interactions are keyed by ID so added or reordered lessons do not shift them.
const L = id => lessons.findIndex(lesson => lesson.id === id);
const choiceError = (step, index) => step.errors?.[index] ?? step.errors?.[step.choices[index]];
async function expectChoiceFeedback(step, index) {
  const text = await page.locator('#feedback').textContent();
  const authored = choiceError(step, index);
  if (authored) assert.equal(text, authored); else assert.match(text, /does not match line/);
}
async function expectDestinationFeedback(step, target, pattern) {
  const text = await page.locator('#feedback').textContent();
  const authored = step.targetErrors?.[target] ?? step.targetError;
  if (authored) assert.equal(text, authored); else assert.match(text, pattern);
  assert.doesNotMatch(text, /Compare the code with the memory diagram/, 'Wrong destinations get a specific message');
}

async function checkConnections(state, label) {
  const objects = visibleObjects(state);
  const expected = objects.filter(object => object.kind === 'pointer' && object.valid && object.target && !object.onePast).map(object => ({ source: object.id, target: object.target }));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const failures = await page.evaluate(({ expected, objects }) => {
    const errors = [], svg = document.getElementById('connections').getBoundingClientRect();
    const cells = [...document.querySelectorAll('#memory [data-object]')];
    // Compiler instances assign independent IDs; compare storage/name, then use the DOM's IDs.
    const cell = id => {
      const object = objects.find(object => object.id === id);
      if (!object) return null;
      return cells.find(element => element.dataset.name === object.name && Number(element.dataset.address) === object.address);
    };
    const visible = element => {
      if (!element) return false;
      const box = element.getBoundingClientRect(), window = element.closest('.memory-window')?.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && (!window || box.right > window.left + 4 && box.left < window.right - 4);
    };
    // Arrows attach only to cells fully inside their array scroll window.
    const fullyVisible = element => {
      if (!visible(element)) return false;
      const box = element.getBoundingClientRect(), window = element.closest('.memory-window')?.getBoundingClientRect();
      return !window || (box.left >= window.left - 1 && box.right <= window.right + 1);
    };
    const paths = [...document.querySelectorAll('[data-pointer]')];
    const connections = expected.filter(item => fullyVisible(cell(item.source)) && fullyVisible(cell(item.target)));
    if (paths.length !== connections.length) errors.push(`Expected ${connections.length} arrows; found ${paths.length}`);
    const onEdge = (point, box) => {
      const x = point.x + svg.left, y = point.y + svg.top;
      return (Math.min(Math.abs(x - box.left), Math.abs(x - box.right)) < 1 && y >= box.top - 1 && y <= box.bottom + 1) ||
        (Math.min(Math.abs(y - box.top), Math.abs(y - box.bottom)) < 1 && x >= box.left - 1 && x <= box.right + 1);
    };
    for (const expected of connections) {
      const path = paths.find(path => path.dataset.pointer === cell(expected.source)?.dataset.object && path.dataset.targetObject === cell(expected.target)?.dataset.object);
      if (!path) { errors.push(`Missing arrow from ${expected.source}`); continue; }
      const points = JSON.parse(path.dataset.route), from = cell(expected.source), to = cell(expected.target);
      if (!onEdge(points[0], from.getBoundingClientRect()) || !onEdge(points.at(-1), to.getBoundingClientRect())) errors.push('Arrow detached from its object');
      const obstacles = [...document.querySelectorAll('#memory .value-cell, #memory .object-name, #memory .object-type, #memory .alias, #memory .address-label code, #memory .frame-name, #memory .frame-heading small, #memory .allocation-heading span, #memory .allocation-heading small, #memory .array-note')].filter(element => element !== from && element !== to && visible(element)).map(element => {
        // Like the router, only the part of a label inside its scrolling array window is an obstacle.
        const r = element.getBoundingClientRect(), clip = element.closest('.memory-window')?.getBoundingClientRect();
        return { left: Math.max(r.left, clip?.left ?? r.left), right: Math.min(r.right, clip?.right ?? r.right), top: r.top, bottom: r.bottom };
      }).filter(box => box.right - box.left >= 4);
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1], b = points[index];
        if (a.x !== b.x && a.y !== b.y) errors.push('Nonorthogonal segment');
        if (obstacles.some(box => {
          const left = box.left - svg.left + 1, right = box.right - svg.left - 1, top = box.top - svg.top + 1, bottom = box.bottom - svg.top - 1;
          return a.x === b.x ? a.x > left && a.x < right && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < bottom : a.y > top && a.y < bottom && Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right;
        })) errors.push('Arrow crosses another value or label');
      }
    }
    return errors;
  }, { expected, objects: objects.map(({id,name,address}) => ({id,name,address})) });
  assert.deepEqual(failures, [], label);
}

mkdirSync('test-results', {recursive:true});
async function checkSelectionCleared() {
  assert.equal(await page.locator('.choice.selected, .destination-selected').count(),0);
  assert.equal(await page.locator('#choices [aria-pressed="true"], #memory [aria-pressed="true"]').count(),0);
  assert.equal(await page.locator('#memory.placing, #memory .drop-hover').count(),0);
  assert.equal(await page.locator('#cancel-choice').isVisible(),false);
  assert.equal(await page.locator('#object-inspector').isVisible(),false);
}
try {
  await page.goto(portable ? pathToFileURL(resolve('portable/C++ Puzzles.html')).href : (process.env.MEMORY_MAPPER_URL || 'http://127.0.0.1:4173'));
  {
    const tabTo = async () => { await page.keyboard.press('Tab'); return page.evaluate(()=>document.activeElement.id||document.activeElement.textContent.trim()); };
    await page.locator('#signin-email').waitFor();
    assert.equal(await page.locator('#game-view').isVisible(),false,'Signed-out visitors see login, not the game');
    assert.match(await page.locator('#auth-preview').textContent(),/any valid email and password/,'The preview build says accounts are not connected');
    assert.ok(await page.locator('#login-code .tok-type').count()>0,'The login example is syntax highlighted');
    assert.equal(await page.locator('.login-intro').getByText('Memory Mapper').count(),0,'The login panel does not stand for one game');
    await page.locator('.login-code-note',{hasText:"letter = 'G'"}).waitFor({timeout:8000});
    assert.equal(await page.locator('#login-code .login-code-line.running').count(),1,'The login example steps through one line at a time');
    assert.equal(await page.locator('#login-code .login-code-line code span').first().evaluate(element=>getComputedStyle(element).fontSize),await page.locator('#login-code .login-code-line code').first().evaluate(element=>getComputedStyle(element).fontSize),'Syntax tokens are not styled as line numbers');
    const headingTop=await page.locator('#auth-login-heading').evaluate(element=>element.getBoundingClientRect().top);
    await page.locator('#signin-email').focus();
    assert.equal(await tabTo(),'signin-password','Tab goes from email to password');
    assert.equal(await tabTo(),'Show');
    assert.equal(await tabTo(),'Sign in');
    assert.equal(await tabTo(),'Forgot password?');
    await page.locator('#signin-form [type="submit"]').click();
    assert.equal(await page.locator('#signin-email-error').textContent(),'Enter your email address.');
    assert.equal(await page.locator('#signin-password-error').textContent(),'Enter your password.');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'signin-email','Focus moves to the first invalid field');
    assert.equal(await page.locator('#signin-email').getAttribute('aria-invalid'),'true');
    await page.locator('#signin-password').fill('example-password');
    assert.equal(await page.locator('#signin-password-error').isVisible(),false,'An error clears when its field is fixed');
    assert.equal(await page.locator('#signin-email-error').isVisible(),true,'Other errors remain');
    await page.locator('#signin-email').fill('not-an-email');
    assert.equal(await page.locator('#signin-email-error').isVisible(),true);
    await page.locator('#signin-form [type="submit"]').click();
    assert.match(await page.locator('#signin-email-error').textContent(),/like name@ufl\.edu/);
    await page.locator('#signin-form .password-toggle').click();
    assert.equal(await page.locator('#signin-password').getAttribute('type'),'text');
    await page.getByRole('link',{name:'Create an account'}).click();
    await page.locator('#auth-signup-heading').waitFor();
    assert.equal(await page.evaluate(()=>location.hash),'#/signup');
    assert.equal(await page.title(),'Create account · C++ Puzzles');
    assert.equal(await page.locator('#auth-signup-heading').evaluate(element=>element.getBoundingClientRect().top),headingTop,'The heading stays put when the form changes');
    assert.equal(await page.locator('#signup-password').inputValue(),'','A password does not carry between forms');
    assert.equal(await page.locator('#signup-email').inputValue(),'not-an-email','The email carries between forms');
    assert.match(await page.locator('#auth-preview').textContent(),/no account is created/);
    assert.equal(await page.locator('body').getByText('across devices').count(),0,'The preview makes no cross-device promise');
    await page.locator('#signup-password').fill('short');
    await page.locator('#signup-form [type="submit"]').click();
    assert.equal(await page.locator('#signup-password-hint').isVisible(),false,'The error replaces the hint');
    assert.equal(await page.locator('#signup-password-error').textContent(),'Use at least 8 characters.');
    await page.goBack();
    await page.locator('#auth-login-heading').waitFor();
    assert.equal(await page.locator('#signin-password').getAttribute('type'),'password','Leaving a form hides its password again');
    assert.equal(await page.locator('#signin-form .password-toggle').textContent(),'Show');
    await page.getByRole('link',{name:'Forgot password?'}).click();
    await page.locator('#auth-reset-heading').waitFor();
    assert.equal(await page.locator('#auth-guest-group').isVisible(),false);
    assert.equal(await page.locator('#auth-preview').textContent(),'Preview build: no reset email is sent.');
    await page.locator('#reset-email').fill('student@ufl.edu');
    await page.locator('#reset-form [type="submit"]').click();
    assert.match(await page.locator('#reset-done').textContent(),/no email was sent to student@ufl\.edu/,'Preview reset does not claim an email was sent');
    assert.equal(await page.locator('#reset-form').isVisible(),false,'Confirmation replaces the form');
    assert.equal(await page.locator('#auth-preview').isVisible(),false,'The notice is not stacked on the confirmation');
    await page.getByRole('link',{name:'Back to sign in'}).click();
    await page.locator('#auth-login-heading').waitFor();
    await page.locator('#signin-email').fill('student@ufl.edu');
    await page.locator('#signin-password').fill('example-password');
    await page.locator('#signin-password').press('Enter');
    await page.locator('#home-heading').waitFor();
    assert.equal(await page.locator('#home-user-name').textContent(),'student');
    assert.equal(await page.locator('#home-heading').evaluate(element=>getComputedStyle(element).outlineStyle),'none','No focus box on the heading after Enter');
    assert.ok(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes('example-password'),'Passwords are never stored');
    assert.equal(await page.locator('[data-game]').count(),3);
    assert.equal(await page.locator('[data-game="memory-leaks"] a').count(),1,'The third game can be opened');
    assert.match(await page.locator('[data-game="memory-leaks"]').textContent(),new RegExp(`Memory Leak Fix-It[\\s\\S]*0 of ${leakCount} exercises complete`));
    assert.match(await page.locator('[data-game="treasure-map"]').textContent(),new RegExp(`Point the Way to Treasure[\\s\\S]*0 of ${treasureCount} exercises complete`));
    assert.equal(await page.locator('.game-grid').count(),1,'The game list is the default');
    assert.equal(await page.getByRole('button',{name:'Path (WIP)'}).count(),0,'The Path layout is gone');
    assert.equal(await page.locator('[data-tab="puzzles"]').getAttribute('aria-pressed'),'true');
    const progressTops=await page.locator('.game-card .game-progress').evaluateAll(items=>items.map(item=>Math.round(item.getBoundingClientRect().top)));
    assert.equal(new Set(progressTops).size,1,'Progress bars line up across cards');
    const actionTops=await page.locator('.game-card .game-action').evaluateAll(items=>items.map(item=>Math.round(item.getBoundingClientRect().top)));
    assert.equal(new Set(actionTops).size,1,'Start buttons line up across cards');
    await page.locator('[data-tab="leaderboard"]').click();
    assert.equal(await page.locator('#home-heading').textContent(),'Leaderboard');
    assert.equal(await page.locator('[data-tab="leaderboard"]').getAttribute('aria-pressed'),'true');
    assert.equal((await page.locator('#home-games').textContent()).trim(),'The leaderboard needs the online version.','The preview build has no leaderboard');
    assert.equal(await page.locator('.game-grid').count(),0);
    await page.evaluate(()=>localStorage.setItem('memory-mapper.home-layout.v1','path'));
    await page.reload();
    await page.locator('#home-heading').waitFor();
    assert.equal(await page.locator('#home-heading').textContent(),'Leaderboard','The chosen tab survives a reload');
    await page.locator('[data-tab="puzzles"]').click();
    assert.equal(await page.locator('#home-heading').textContent(),'Choose a puzzle');
    await page.evaluate(id=>localStorage.setItem('memory-mapper.completed.v2:student@ufl.edu',JSON.stringify([id])),lessons[0].id);
    await page.reload();
    await page.locator('.game-grid').waitFor();
    assert.match(await page.locator('[data-game="memory-map"]').textContent(),new RegExp(`1 of ${lessons.length} exercises`));
    await page.locator('#sign-out').click();
    await page.locator('#signin-email').waitFor();
    assert.equal(await page.locator('#signin-email').inputValue(),'','Sign-out clears the form');
    await page.locator('#signin-email').fill('instructor@ufl.edu');
    await page.locator('#signin-password').fill('example-password');
    await page.locator('#signin-password').press('Enter');
    await page.locator('#home-create-level').waitFor();
    for(const size of [{width:1280,height:800},{width:390,height:800}]){
      await page.setViewportSize(size);
      const [button,toggle]=await Promise.all([page.locator('#home-create-level').boundingBox(),page.locator('[data-tab="puzzles"]').boundingBox()]);
      assert.equal(button.height,toggle.height,'Create a level is as tall as the tabs at '+size.width+'px');
      assert.equal(await page.locator('#home-create-level').evaluate(element=>getComputedStyle(element).fontSize),await page.locator('[data-tab="puzzles"]').evaluate(element=>getComputedStyle(element).fontSize));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'No page scroll at '+size.width+'px');
    }
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('#sign-out').click();
    await page.locator('#signin-email').waitFor();
    await page.locator('#auth-guest').click();
    await page.locator('#home-heading').waitFor();
    assert.equal(await page.locator('#home-user-name').textContent(),'Guest');
    assert.match(await page.locator('[data-game="memory-map"]').textContent(),new RegExp(`0 of ${lessons.length} exercises`),'A guest does not inherit an account\'s progress');
    await page.getByRole('link',{name:'Start Memory Mapper'}).click();
  }
  await page.getByRole('button',{name:'Set value: value, 5',exact:true}).waitFor();
  assert.equal(await page.locator('#program-panel').isVisible(),true);
  assert.equal(await page.locator('.code-line').count(),lessons[0].source.split('\n').length);
  assert.equal(await page.locator('[data-choice][draggable="true"]').count(),4);
  assert.equal(await page.locator('.gator-signature').count(),0);
  assert.equal(await page.getByText('Orange & blue',{exact:true}).count(),0);
  assert.equal(await page.locator('#game-view .uf-badge').isVisible(),true);
  assert.ok(await page.locator('#code-lines .tok-type').count()>0,'Source is syntax highlighted');
  assert.equal(await page.locator('#sync-status').textContent(),'Offline','No backend configured in this build');
  assert.equal(await page.locator('#step-back').isDisabled(),true);
  await page.locator('#help').click();
  await page.locator('#help-dialog').waitFor({state:'visible'});
  await page.getByRole('button',{name:'Close instructions',exact:true}).click();
  // Destination selection can be changed/cancelled without executing a move.
  await page.locator('[data-target="heap"]').click();
  assert.equal(await page.locator('[data-target="heap"].destination-selected').count(),1);
  assert.equal(await page.locator('[data-target="heap"]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('[data-target="heap"] .target-sweep').evaluate(element=>getComputedStyle(element).animationName),'none');
  assert.equal(await page.locator('[data-target="heap"] .target-wave').evaluate(element=>getComputedStyle(element).visibility),'hidden');
  await page.locator('[data-target="heap"]').click();
  assert.equal(await page.locator('.destination-selected').count(),0);
  await page.locator('.frame-heading').click();
  assert.equal(await page.locator('.frame.destination-selected').count(),1);
  await page.locator('.variable-zone').hover();
  assert.equal(await page.locator('.frame.destination-selected').locator(':scope > .target-outline .target-sweep').evaluate(element=>getComputedStyle(element).animationName),'none');
  assert.equal(await page.locator('.variable-zone .target-sweep').evaluate(element=>getComputedStyle(element).animationName),'drop-target-wave','Only the selected box stops; nearby unselected boxes still animate');
  await page.locator('#toggle-addresses').click();
  assert.equal(await page.locator('.frame.destination-selected').count(),1,'Selection survives a display toggle');
  await page.locator('#toggle-addresses').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.destination-selected').count(),0);
  await page.screenshot({path:'test-results/guided-desktop.png',fullPage:true});
  // Wrong value via actual drag/drop leaves the source marker and memory unchanged.
  await page.locator('[data-target="heap"]').click();
  await page.getByRole('button',{name:'Set value: value, 6',exact:true}).dragTo(page.locator('.frame-heading'));
  assert.equal(await page.locator('.destination-selected').count(),0,'A real drag replaces an earlier destination selection');
  await expectChoiceFeedback(lessons[0].steps[0], lessons[0].steps[0].choices.findIndex(choice => /= 6$/.test(choice)));
  await checkSelectionCleared();
  assert.ok(!(await page.locator('#feedback').textContent()).includes(lessons[0].steps[0].hint));
  assert.equal(await page.locator('#next').isDisabled(),true);
  assert.equal(await page.locator('[data-object]').count(),0);
  await page.locator('#next').click({force:true});
  assert.equal(await page.locator('.code-line.active').getAttribute('data-line'),'6');
  await page.getByRole('button',{name:'Set value: value, 5',exact:true}).click();
  assert.match(await page.locator('#interaction-help').textContent(),/tap or drop it where it goes/);
  const outlines = page.locator('.target-base');
  assert.ok(await outlines.count() >= 3);
  assert.ok(await outlines.evaluateAll(rects=>rects.every(rect=>getComputedStyle(rect).animationName==='none')));
  assert.equal(await page.locator('.drop-label').count(),0);
  await page.mouse.move(10,800);
  assert.equal(await page.locator('.cue-near').count(),0,'Selecting a piece must not animate the whole diagram');
  const stackZone = await page.locator('[data-target="stack"]').boundingBox();
  await page.mouse.move(stackZone.x+stackZone.width/2,stackZone.y+stackZone.height+18);
  assert.equal(await page.locator('[data-target="stack"].cue-near').count(),1,'The moving border starts before reaching the box');
  assert.equal(await page.locator('.heap-region .cue-near').count(),0);
  const sweep = page.locator('[data-target="stack"].cue-near .target-sweep');
  assert.equal(await sweep.evaluate(rect=>getComputedStyle(rect).animationName),'drop-target-wave');
  const beforeDash = await sweep.evaluate(rect=>getComputedStyle(rect).strokeDashoffset);
  await page.waitForTimeout(120);
  assert.notEqual(await sweep.evaluate(rect=>getComputedStyle(rect).strokeDashoffset),beforeDash);
  const heapZone = await page.locator('[data-target="heap"]').boundingBox();
  await page.mouse.move(heapZone.x+heapZone.width/2,heapZone.y-18);
  assert.equal(await page.locator('[data-target="heap"].cue-near').count(),1);
  assert.equal(await page.locator('.stack-region .cue-near').count(),0,'Approaching Heap stops all Stack animation');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('.cue-near .target-sweep').evaluate(rect=>getComputedStyle(rect).animationName),'none');
  assert.equal(await page.locator('.cue-near .target-wave').evaluate(rect=>getComputedStyle(rect).visibility),'hidden');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.mouse.move(10,800);
  assert.equal(await page.locator('.cue-near').count(),0);
  await page.locator('[data-target="heap"]').focus();
  assert.equal(await page.locator('[data-target="heap"].cue-near').count(),1,'Keyboard focus gets the same local cue');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.placing').count(),0);
  assert.ok(await page.locator('.target-wave, .target-sweep').count()>0);
  assert.equal(await page.locator('.target-base').first().evaluate(element=>getComputedStyle(element).visibility),'visible');
  assert.ok(await page.locator('.drop-zone.drop-cue').evaluateAll(targets=>targets.every(target=>getComputedStyle(target).borderTopColor==='rgba(0, 0, 0, 0)')),'Empty slots draw their dashed border in SVG');
  assert.ok(await page.locator('.frame.drop-cue').evaluateAll(targets=>targets.every(target=>getComputedStyle(target).borderTopColor!=='rgba(0, 0, 0, 0)')),'Existing objects keep a solid border at rest');
  await page.getByRole('button',{name:'Set value: value, 5',exact:true}).click();
  await page.locator('[data-target="heap"]').click();
  await expectDestinationFeedback(lessons[0].steps[0],'heap',/New heap object is only for memory created with new/);
  await checkSelectionCleared();
  assert.equal(await page.locator('#next').isDisabled(),true);
  await page.locator('.frame-heading').click();
  assert.equal(await page.locator('#next').isDisabled(),true,'Clicking another box after an error only selects it');
  await page.locator('[data-choice="0"]').click();
  assert.equal(await page.locator('#next').isEnabled(),true);
  await page.locator('#next').click();
  assert.equal(await page.locator('.object.drop-cue, .object-header .target-outline').count(),0);
  assert.ok(await page.locator('.value-cell[data-target]>.target-outline').count()>0);
  for (let index=0;index<lessons.length;index++) {
    await page.locator(`[data-lesson="${index}"]`).click();
    for (const [i,step] of lessons[index].steps.entries()) {
      await page.locator('[data-choice="0"]').waitFor();
      assert.equal(await page.locator('#program-panel').isVisible(),true);
      assert.equal(await page.locator('.code-line.active').getAttribute('data-line'),String(step.line));
      assert.equal(await page.locator('[data-choice]').count(),4);
      assert.equal(await page.locator('[data-choice] svg').count(),0);
      for(const target of ['stack','heap']) assert.ok(await page.locator(`[data-target="${target}"]`).evaluate(element=>element.getBoundingClientRect().height>=40));
      assert.ok((await page.locator('#instruction').textContent()).startsWith(`Line ${step.line}${lessons[index].source.split('\n')[step.line-1].trim()}`),'Instruction names the highlighted line');
      assert.equal(await page.locator('[data-target="stack"]').count(),1);
      assert.equal(await page.locator('[data-target="heap"]').count(),1);
      if(index===L('lifetime')&&i===lessons[L('lifetime')].steps.findIndex(step=>step.choices[0]==='delete numberPtr')){
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/delete-step.png',fullPage:true});
        await page.setViewportSize({width:390,height:844});
        await page.locator('#move').screenshot({path:'test-results/delete-pieces-mobile.png'});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
        const pieceBoxes = await page.locator('[data-choice]').evaluateAll(pieces=>pieces.map(piece=>({x:piece.offsetLeft,y:piece.offsetTop,width:piece.offsetWidth})));
        assert.equal(pieceBoxes[0].y,pieceBoxes[1].y);
        assert.equal(pieceBoxes[2].y,pieceBoxes[3].y);
        assert.equal(pieceBoxes[0].width,pieceBoxes[1].width);
        await page.setViewportSize({width:1440,height:1000});
        await page.getByRole('button',{name:'Set to nullptr: pointer numberPtr',exact:true}).click();
        assert.match(await page.locator('#announcement').textContent(),/Set to nullptr/);
        assert.ok(!(await page.locator('#announcement').textContent()).includes('= nullptr'));
        await page.locator('[data-target="object:main:numberPtr"]').click();
        assert.match(await page.locator('#feedback').textContent(),/does not free the heap integer/);
        await checkSelectionCleared();
        await page.locator('#hint').click();
        assert.equal(await page.locator('#hint-text').isVisible(),true);
        await page.getByRole('button',{name:'Set to nullptr: pointer numberPtr',exact:true}).click();
        await page.locator('[data-target="object:main:numberPtr"]').click();
        assert.equal(await page.locator('#hint-text').isVisible(),false);
        assert.equal(await page.locator('[data-target="heap"]').count(),1);
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/delete-feedback.png',fullPage:true});
      }
      if(index===L('arrays')&&i===5){
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/pieces-desktop.png',fullPage:true});
      }
      if(index===L('arrays')&&i===3) {
        for (let element=0;element<3;element++) {
          await page.locator('.array-grid .value-cell').nth(element).hover();
          assert.equal(await page.locator('.array-grid .value-cell.cue-near').count(),1,'Adjacent array values highlight one at a time');
          assert.equal(await page.locator('.array-grid .value-cell').nth(element).evaluate(cell=>cell.classList.contains('cue-near')),true);
          assert.equal(await page.locator('.heap-allocation .drop-cue.cue-near').count(),1,'Array summary and elements share one inner highlight');
          assert.equal(await page.locator('.heap-allocation.cue-near').count(),1);
        }
        await page.screenshot({path:'test-results/one-inner-array-highlight.png',fullPage:true});
      }
      await checkConnections(i ? preparedLessons[index].checkpoints[i-1] : preparedLessons[index].initial, `${lessons[index].id}/${i} before placement`);
      if(index===L('frames')&&i===1){
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/drop-targets.png',fullPage:true});
        await page.locator('[data-choice="0"]').click();
        await page.screenshot({path:'test-results/active-drop-targets.png',fullPage:true});
        // A call dropped on an existing frame or the region heading is a wrong destination, not a shortcut.
        for (const wrong of [page.locator('.frame .frame-heading').first(), page.locator('.stack-region .region-title')]) {
          await page.locator('[data-choice="0"]').dragTo(wrong);
          assert.equal(await page.locator('#next').isEnabled(),false,'A call must go to the New function destination');
          await expectDestinationFeedback(lessons[index].steps[i], 'frame:main', /stack frame|function/);
        }
        const stackZone = await page.locator('[data-target="stack"]').boundingBox(), onlyFrame = await page.locator('.frame').boundingBox();
        assert.ok(stackZone.y>=onlyFrame.y+onlyFrame.height,'New function sits below the existing frames');
        await page.locator('[data-choice="0"]').dragTo(page.locator('[data-target="stack"]'));
        const frameNames = await page.locator('.frame .frame-name code').allTextContents();
        assert.deepEqual(frameNames,['main()','addOne()'],'Frames build downward in call order');
      }else if(index===L('placement')&&i===1){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.heap-region .region-title'));
        assert.equal(await page.locator('#next').isEnabled(),false,'Allocation must go to the New heap object destination');
        await page.locator('[data-choice="0"]').dragTo(page.locator('[data-target="heap"]'));
      }else if(index===L('placement')&&i===2){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.frame .object-header'));
      }else if(index===L('placement')&&i===5){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.frame .object[data-variable="p"] .object-header'));
      }else if(index===L('lifetime')&&i===lessons[L('lifetime')].steps.findIndex(step=>step.choices[0]==='delete numberPtr')){
        await page.getByRole('button',{name:'Remove value: pointer numberPtr',exact:true}).dragTo(page.locator('.heap-allocation .allocation-heading'));
      }else if(index===L('arrays')&&i===6){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.array-grid .value-cell').last());
      }else if(index===L('frames')&&i===3){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.frame').last().locator('.value-cell').first());
      }else if(index===L('aliases')&&i===2){
        // Selecting does not decorate every value; approaching a tile activates only that tile.
        await page.locator('[data-target="object:main:x"]').click();
        assert.equal(await page.locator('#object-inspector').isVisible(),true);
        assert.equal(await page.locator('[data-target="object:main:x"].destination-selected').count(),1);
        await page.locator('[data-target="object:main:p"]').hover();
        assert.equal(await page.locator('.frame .drop-cue.cue-near:not(.destination-selected)').count(),0,'A selected inner value suppresses sibling animation');
        await page.locator('[data-target="object:main:p"]').focus();
        assert.equal(await page.locator('[data-target="object:main:p"].cue-near').count(),0,'Keyboard focus respects the selected sibling too');
        await page.keyboard.press('Escape');
        const idleBox = await page.locator('[data-target="object:main:x"]').boundingBox();
        idleBox.y += await page.evaluate(()=>scrollY);
        await page.locator('[data-choice="0"]').click();
        assert.equal(await page.locator('#object-inspector').isVisible(),false);
        assert.equal(await page.locator('.drop-label').count(),0);
        for (const target of ['object:main:x','object:main:p']) {
          const cell = page.locator(`[data-target="${target}"]`);
          assert.equal(await cell.evaluate(element=>getComputedStyle(element).boxShadow),'none');
        }
        const selectedBox = await page.locator('[data-target="object:main:x"]').boundingBox();
        selectedBox.y += await page.evaluate(()=>scrollY);
        assert.deepEqual(selectedBox,idleBox,'Holding a piece must not move or resize its destination');
        await checkConnections(preparedLessons[index].checkpoints[i-1], 'Alias selection');
        const nearValue = await page.locator('[data-target="object:main:x"]').boundingBox();
        const mainFrame = await page.locator('.frame').first().boundingBox();
        const stackBox = await page.locator('[data-target="stack"]').boundingBox();
        const approachX = nearValue.x-30, approachY = nearValue.y+nearValue.height/2;
        assert.ok(approachX<mainFrame.x,'Test point must be outside both the frame and value');
        await page.mouse.move(approachX,approachY);
        assert.equal(await page.locator('[data-target="object:main:x"].cue-near').count(),1);
        assert.equal(await page.locator('.frame.cue-near').count(),1,'Outer frame animates independently before entry');
        assert.ok(await page.locator('.cue-near').count()>=2,'Nested proximity zones must not suppress each other');
        assert.equal(await page.locator('.heap-region .cue-near').count(),0);
        assert.equal(await page.locator('[data-target="object:main:x"] .target-wave').evaluate(element=>getComputedStyle(element).visibility),'visible');
        assert.equal(await page.locator('[data-target="object:main:x"] .target-underlay').evaluate(element=>getComputedStyle(element).visibility),'visible');
        const pointerBox = await page.locator('[data-target="object:main:p"]').boundingBox();
        await page.mouse.move((nearValue.x+nearValue.width+pointerBox.x)/2,nearValue.y+nearValue.height/2);
        assert.equal(await page.locator('.frame .drop-cue.cue-near').count(),1,'Overlapping inner proximity areas have one winner');
        await page.mouse.move(pointerBox.x+pointerBox.width/2,pointerBox.y+pointerBox.height/2);
        assert.equal(await page.locator('[data-target="object:main:p"].cue-near').count(),1);
        assert.equal(await page.locator('[data-target="object:main:x"].cue-near').count(),0);
        assert.equal(await page.locator('.frame.cue-near').count(),1,'Outer frame remains active with its nearest inner box');
        await page.locator('.variable-zone').hover();
        assert.equal(await page.locator('.frame .drop-cue.cue-near').count(),1);
        assert.equal(await page.locator('.variable-zone.cue-near').count(),1);
        await page.mouse.move(approachX,approachY);
        await page.screenshot({path:'test-results/alias-drop-targets.png',fullPage:true});
        const betweenX = mainFrame.x+mainFrame.width/2, betweenY = (mainFrame.y+mainFrame.height+stackBox.y)/2;
        await page.mouse.move(betweenX,betweenY);
        assert.equal(await page.locator('[data-target="stack"].cue-near').count(),1);
        assert.equal(await page.locator('.frame.cue-near').count(),1,'Nearby sibling boxes animate together in their shared gap');
        await page.mouse.move(10,800);
        assert.equal(await page.locator('.cue-near').count(),0,'Moving away stops every proximity animation');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.drop-label:visible').count(),0);
        const piece = await page.locator('[data-choice="0"]').boundingBox();
        const value = await page.locator('[data-target="object:main:x"]').boundingBox();
        await page.mouse.move(piece.x+piece.width/2,piece.y+piece.height/2);
        await page.mouse.down();
        await page.mouse.move(approachX,approachY,{steps:12});
        await page.mouse.move(approachX+1,approachY);
        assert.equal(await page.locator('.frame.cue-near').count(),1,'Dragging activates the frame before entering it');
        assert.equal(await page.locator('[data-target="object:main:x"].cue-near').count(),1,'Dragging activates the nearby nested value too');
        await page.mouse.move(betweenX,betweenY,{steps:8});
        await page.mouse.move(betweenX+1,betweenY);
        assert.equal(await page.locator('[data-target="stack"].cue-near').count(),1,'Dragging between boxes activates both');
        assert.equal(await page.locator('.frame.cue-near').count(),1);
        assert.equal(await page.locator('.heap-region .cue-near').count(),0);
        await page.screenshot({path:'test-results/nearby-frame-and-upper-box.png',fullPage:true});
        await page.mouse.move(value.x+value.width/2,value.y+value.height/2,{steps:12});
        const heldValue = await page.locator('[data-target="object:main:x"]').boundingBox();
        await page.mouse.move(heldValue.x+heldValue.width/2,heldValue.y+heldValue.height/2);
        await page.mouse.move(heldValue.x+heldValue.width/2+1,heldValue.y+heldValue.height/2);
        assert.equal(await page.locator('#memory.placing').count(),1);
        assert.equal(await page.locator('[data-target="object:main:x"].drop-hover').count(),1);
        assert.equal(await page.locator('[data-target="object:main:x"].cue-near').count(),1);
        assert.equal(await page.locator('.heap-region .cue-near').count(),0);
        assert.equal(await page.locator('.frame .drop-cue.cue-near').count(),1,'Native dragging also keeps one inner cue');
        // Moving through child labels must retain one hover class without toggling it.
        await page.evaluate(() => {
          window.hoverChanges = 0;
          window.hoverObserver = new MutationObserver(records => { window.hoverChanges += records.filter(record => record.attributeName === 'class').length; });
          window.hoverObserver.observe(document.querySelector('[data-target="object:main:x"]'), { attributes:true });
        });
        await page.mouse.move(heldValue.x+heldValue.width/2,heldValue.y+heldValue.height-8,{steps:5});
        assert.equal(await page.evaluate(()=>window.hoverChanges),0,'Hover must not flicker between children');
        await page.evaluate(()=>window.hoverObserver.disconnect());
        for (const region of ['.stack-region','.heap-region']) {
          const whitespace = await page.locator(region).boundingBox();
          await page.mouse.move(whitespace.x+whitespace.width-8,whitespace.y+whitespace.height-4,{steps:5});
          await page.mouse.move(whitespace.x+whitespace.width-7,whitespace.y+whitespace.height-4);
          await page.waitForFunction(()=>!document.querySelector('.drop-hover'));
          assert.equal(await page.locator('.stack-region.drop-hover, .heap-region.drop-hover').count(),0);
          assert.equal(await page.locator('.drop-hover').count(),0,'Region whitespace is not an invisible destination');
        }
        await page.mouse.move(heldValue.x+heldValue.width/2,heldValue.y+heldValue.height/2,{steps:5});
        await page.screenshot({path:'test-results/alias-drag-hover.png',fullPage:true});
        await page.mouse.up();
      }else{
        await page.locator('[data-choice="0"]').focus();
        await page.keyboard.press('Enter');
        await page.locator(`[data-target="${step.target}"]`).first().focus();
        await page.keyboard.press('Enter');
      }
      assert.equal(await page.locator('#next').isEnabled(),true,`${lessons[index].id}/${i}`);
      for (const width of [1440,1267,390]) {
        await page.setViewportSize({width,height:1000});
        await checkConnections(preparedLessons[index].checkpoints[i], `${lessons[index].id}/${i}, ${width}px`);
      }
      await page.setViewportSize({width:1440,height:1000});
      if(index===L('arrays')&&i===2) {
        await checkConnections(preparedLessons[index].checkpoints[i], 'Array pointer after returning to desktop');
        const points = await page.locator('[data-pointer]').getAttribute('data-route');
        assert.ok(JSON.parse(points).length<=3,'Adjacent array pointer connects with at most one bend');
        await page.screenshot({path:'test-results/array-pointer-step3.png',fullPage:true});
      }
      if(index===L('frames')&&i===2){
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/frames-desktop.png',fullPage:true});
      }
      if(index===L('arrays')&&i===5){
        assert.equal(await page.locator('#connections path[marker-end]').count(),1);
        assert.ok(await page.locator('.array-grid .value-cell').evaluateAll(cells=>Math.abs(cells[0].getBoundingClientRect().right-cells[1].getBoundingClientRect().left)<=1),'Array cells must be adjacent');
        assert.equal(await page.locator('.address-label').first().isVisible(),true);
        assert.ok(await page.locator('.address-label').first().evaluate(element=>parseFloat(getComputedStyle(element).fontSize)>=14));
        await page.locator('#toggle-addresses').click();
        assert.equal(await page.locator('.address-label').first().isVisible(),false);
        await page.locator('#toggle-addresses').click();
        await page.locator('.array-element [data-inspect]').nth(1).click();
        assert.match(await page.locator('#object-inspector').textContent(),/consecutive bytes/);
        const addresses = await page.locator('.array-grid .address-label code').allTextContents();
        const elementSize = Number((await page.locator('.array-grid .address-label small').first().textContent()).split(' ')[0]);
        for (let element=1;element<addresses.length;element++) assert.equal(Number(addresses[element])-Number(addresses[element-1]),elementSize);
        assert.equal(await page.locator('.memory-context, .byte-cells, .allocation-bracket, #toggle-bytes').count(),0);
        assert.match(await page.locator('.array-note').textContent(),/^12 contiguous bytes \(3 × 4 B\): 0x[0-9a-f]+–0x[0-9a-f]+$/);
        assert.deepEqual(await page.locator('.array-grid .object-name').allTextContents(),['scores[0]','scores[1]','scores[2]'],'Heap array elements are named through their pointer');
        assert.deepEqual(await page.locator('.array-grid .value-cell').evaluateAll(cells=>cells.map(cell=>getComputedStyle(cell,'::before').content)),['"4 B"','"4 B"','"4 B"'],'Element byte sizes are visible');
        assert.deepEqual(addresses,preparedLessons[index].checkpoints[i].heap[0].children.map(child=>formatAddress(child.address)),'Element addresses come from the snapshot');
        assert.match(await page.locator('[data-object]').filter({has:page.locator('.pointer-number')}).first().textContent(),/^stores\s*0x[0-9a-f]+→ scores\[0\] \(10\)$/);
        await page.getByRole('button',{name:'Close memory details'}).click();
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/array-desktop.png',fullPage:true});
        await page.setViewportSize({width:1267,height:1000});
        assert.ok(await page.locator('.memory-window').evaluate(window=>window.querySelector('.array-element:last-child').getBoundingClientRect().right<=window.getBoundingClientRect().right),'Three-element array must fit at 1267px');
        await page.screenshot({path:'test-results/array-1267px.png',fullPage:true});
        await page.setViewportSize({width:390,height:844});
        await page.locator('#game-view .memory-panel').screenshot({path:'test-results/array-mobile.png'});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
        await page.setViewportSize({width:1440,height:1000});
      }
      await page.locator('#next').click();
    }
    await page.locator('#completion').waitFor({state:'visible'});
  }
  assert.equal(await page.locator('#saved-progress').textContent(),`${lessons.length} of ${lessons.length} objectives complete`);
  // Complete every checkpoint in reverse selection order through the same validator.
  for (let index=0;index<lessons.length;index++) {
    await page.locator(`[data-lesson="${index}"]`).click();
    for (const [i,step] of lessons[index].steps.entries()) {
      await page.locator('[data-choice="0"]').waitFor();
      if(index===L('frames')&&i===0) {
        await page.locator('[data-target="heap"]').click();
        await page.locator('[data-choice="0"]').click();
        await expectDestinationFeedback(step,'heap',/New heap object is only for memory created with new/);
        assert.equal(await page.locator('#next').isDisabled(),true);
        assert.equal(await page.locator('[data-object]').count(),0);
        await checkSelectionCleared();
        await page.locator('.frame-heading').click();
        await page.locator('[data-choice="1"]').click();
        await expectChoiceFeedback(step,1);
        await checkSelectionCleared();
        assert.equal(await page.locator('[data-object]').count(),0);
        await page.locator('.frame-heading').click();
        await page.locator('#cancel-choice').click();
        assert.equal(await page.locator('.destination-selected').count(),0);
      }
      let target = page.locator(`[data-target="${step.target}"]`).first();
      if(index===L('arrays')&&i===6) target = page.locator('.array-grid .value-cell').last();
      if(index===L('placement')&&i===2) target = page.locator('.frame [data-variable="x"] .value-cell');
      await target.focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.destination-selected').count(),1);
      assert.equal(await target.getAttribute('aria-pressed'),'true');
      assert.equal(await page.locator('.destination-selected').locator(':scope > .target-outline .target-sweep').evaluate(element=>getComputedStyle(element).animationName),'none');
      assert.equal(await page.locator('.destination-selected').locator(':scope > .target-outline > .target-wave').evaluate(element=>getComputedStyle(element).visibility),'hidden');
      assert.match(await page.locator('#interaction-help').textContent(),/selected. Choose a piece/);
      await page.mouse.move(10,800);
      assert.equal(await page.locator('.destination-selected').count(),1,'Destination selection persists away from the pointer');
      assert.equal(await page.locator('.destination-selected').evaluate(element=>getComputedStyle(element).outlineStyle),'solid');
      assert.equal(await page.locator('.destination-selected').evaluate(element=>getComputedStyle(element).outlineColor),'rgb(199, 219, 255)');
      if(index===L('frames')&&i===0) await page.screenshot({path:'test-results/destination-first-frame.png',fullPage:true});
      if(index===L('aliases')&&i===2) await page.screenshot({path:'test-results/destination-first-alias.png',fullPage:true});
      await page.locator('[data-choice="0"]').focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#next').isEnabled(),true,`Destination-first ${lessons[index].id}/${i}`);
      assert.equal(await page.locator('.destination-selected').count(),0);
      await checkConnections(preparedLessons[index].checkpoints[i],`Destination-first ${lessons[index].id}/${i}`);
      await page.locator('#next').click();
    }
    await page.locator('#completion').waitFor({state:'visible'});
  }
  await page.getByRole('button',{name:'Try in Sandbox',exact:true}).click();
  await page.locator('#lesson-select').selectOption('copy');
  await page.locator('#compile').click();
  await page.waitForFunction(()=>!document.getElementById('step').disabled);
  for(let step=0;step<24&&(await page.locator('.pointer-number').count())<2;step++){
    await page.locator('#step').click();
    await page.waitForFunction(()=>!document.getElementById('compile').disabled);
  }
  assert.equal(await page.locator('.pointer-number').count(),2);
  const copiedAddresses=await page.locator('.pointer-number').allTextContents();
  assert.equal(copiedAddresses[0],copiedAddresses[1]);
  const copyObject=page.locator('.frame .object').filter({has:page.locator('.object-name',{hasText:/^copy$/})});
  await copyObject.locator('[data-inspect]').click();
  assert.match(await page.locator('#object-inspector').textContent(),/one object/);
  assert.equal(await page.locator('[data-pointer]').count(),2);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await page.locator('[data-pointer]').evaluateAll(paths=>paths.every(path=>{
    const origin=path.ownerSVGElement.getBoundingClientRect();
    const unrelated=[...document.querySelectorAll('[data-object]')].filter(cell=>cell.dataset.object!==path.dataset.pointer&&cell.dataset.object!==path.dataset.targetObject).map(cell=>cell.getBoundingClientRect());
    for(let sample=1;sample<100;sample++){
      const point=path.getPointAtLength(path.getTotalLength()*sample/100);
      if(unrelated.some(box=>point.x+origin.left>box.left+2&&point.x+origin.left<box.right-2&&point.y+origin.top>box.top+2&&point.y+origin.top<box.bottom-2))return false;
    }
    return true;
  })),'Pointer lines must not cross another stored value');
  assert.ok(await page.locator('.code-reference').count()>0);
  assert.equal(await page.locator('.value-cell.related-object').count(),2);
  await page.locator('#toggle-addresses').click();
  assert.deepEqual(await page.locator('.pointer-number').allTextContents(),copiedAddresses);
  await page.locator('#toggle-addresses').click();
  await page.screenshot({path:'test-results/pointer-copy.png',fullPage:true});
  for(let step=0;step<24&&(await page.locator('.heap-allocation .value-cell').first().textContent()).trim()!=='9';step++){
    await page.locator('#step').click();
    await page.waitForFunction(()=>!document.getElementById('compile').disabled);
  }
  assert.equal((await page.locator('.heap-allocation .value-cell').first().textContent()).trim(),'9');
  assert.deepEqual(await page.locator('.pointer-number').allTextContents(),copiedAddresses);
  for(let step=0;step<24&&await page.locator('.heap-allocation').count();step++){
    await page.locator('#step').click();
    await page.waitForFunction(()=>!document.getElementById('compile').disabled);
  }
  assert.equal(await page.locator('.heap-allocation').count(),0);
  assert.equal(await page.locator('.pointer-value.invalid').count(),2);
  assert.deepEqual(await page.locator('.pointer-number').allTextContents(),copiedAddresses);
  await copyObject.locator('[data-inspect]').click();
  assert.match(await page.locator('#object-inspector').textContent(),/Do not dereference/);
  assert.equal(await page.locator('[data-pointer]').count(),0);
  await page.screenshot({path:'test-results/pointer-copy-deleted.png',fullPage:true});
  assert.match(await page.locator('.pointer-dangling').first().textContent(),/dangling: freed/);
  await page.locator('#back').click();
  assert.equal(await page.locator('.heap-allocation').count(),1,'Back shows the state before deletion');
  assert.match(await page.locator('#engine-status').textContent(),/^Viewing step/);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('.heap-allocation').count(),1);
  for(let step=0;step<4&&(await page.locator('#engine-status').textContent()).startsWith('Viewing');step++) await page.locator('#step').click();
  assert.equal(await page.locator('.heap-allocation').count(),0,'Step moves forward through stored states again');
  assert.deepEqual(await page.locator('.pointer-number').allTextContents(),copiedAddresses);
  // Extra code exercises interior targets and horizontal scroll beyond the authored lessons.
  const longArraySource = 'int main() {\n  int* data = new int[10];\n  int* middle = data + 4;\n  int* last = data + 9;\n  *middle = 7;\n  return 0;\n}';
  const longArrayRun = compile(longArraySource);
  let longArrayState = snapshot(longArrayRun.sim);
  while (!longArrayRun.sim.atEnd && longArrayState.heap[0]?.children[4]?.value !== 7) { advance(longArrayRun.sim); longArrayState = snapshot(longArrayRun.sim); }
  assert.equal(longArrayState.heap[0].children[4].value,7);
  await page.locator('#edit-code').click();
  await page.locator('#editor').fill(longArraySource);
  assert.ok(await page.locator('#editor-highlight .tok-keyword').count()>0,'Sandbox editor is highlighted behind the textarea');
  assert.equal(await page.locator('#editor-highlight').textContent(),`${longArraySource}
`,'Highlight layer mirrors the editable text');
  assert.equal(await page.locator('#editor').evaluate(editor=>getComputedStyle(editor).caretColor),'rgb(255, 255, 255)');
  await page.locator('#compile').click();
  await page.waitForFunction(()=>!document.getElementById('step').disabled);
  for(let step=0;step<60;step++) {
    if(await page.locator('.array-grid .value-cell').count() && (await page.locator('.array-grid .value-cell').nth(4).textContent()).trim()==='7') break;
    await page.locator('#step').click();
    await page.waitForFunction(()=>!document.getElementById('compile').disabled);
  }
  assert.equal((await page.locator('.array-grid .value-cell').nth(4).textContent()).trim(),'7');
  for (const width of [1440,1267,390]) {
    await page.setViewportSize({width,height:1000});
    for (const index of [0,4,9]) {
      await page.locator('.array-element').nth(index).evaluate(element => {
        const window = element.closest('.memory-window'), box = element.getBoundingClientRect(), viewport = window.getBoundingClientRect();
        window.scrollLeft += box.left - viewport.left - (window.clientWidth - box.width)/2;
      });
      await checkConnections(longArrayState,`Long array target ${index} at ${width}px`);
      if(width===1267&&index===4) await page.screenshot({path:'test-results/interior-array-pointer.png',fullPage:true});
    }
  }
  await page.setViewportSize({width:1440,height:1000});
  await page.locator('#edit-code').click();
  await page.locator('#editor').fill('int main() {\n  int changed = 42;\n  int* p = new int[4];\n  p[2] = changed;\n  return 0;\n}');
  await page.locator('#compile').click();
  await page.getByRole('button',{name:'Step',exact:true}).waitFor({state:'visible'});
  await page.waitForFunction(()=>!document.getElementById('step').disabled);
  for(let i=0;i<7;i++){if(await page.locator('#step').isEnabled()){await page.locator('#step').click();await page.waitForFunction(()=>!document.getElementById('compile').disabled);}}
  await page.screenshot({path:'test-results/sandbox-desktop.png',fullPage:true});
  await page.locator('#run').click();
  await page.waitForFunction(()=>document.getElementById('engine-status').textContent==='Finished');
  assert.match(await page.locator('#memory').textContent(),/Memory leak/);
  assert.match(await page.locator('#memory').textContent(),/42/);
  await page.locator('#edit-code').click();
  await page.locator('#editor').fill('int main(){ int nope = ; }');
  assert.equal(await page.locator('#step').isDisabled(),true);
  await page.locator('#compile').click();
  await page.waitForFunction(()=>document.getElementById('run-status').textContent.includes('Compilation failed'));
  await page.locator('#editor').fill('int main(){while(true){}}');
  await page.locator('#compile').click();
  await page.waitForFunction(()=>!document.getElementById('run').disabled);
  await page.locator('#run').click();
  await page.waitForFunction(()=>document.getElementById('engine-status').textContent==='Stopped');
  assert.match(await page.locator('#run-status').textContent(),/limit/);
  // Library support must remain executable without cluttering the memory diagram.
  await page.locator('#edit-code').click();
  const outputExample = '#include <iostream>\nint total = 12;\nint main() {\n  int local = 3;\n  cout << total + local << endl;\n  return 0;\n}';
  await page.locator('#editor').fill(outputExample);
  await page.locator('#compile').click();
  await page.waitForFunction(()=>!document.getElementById('step').disabled);
  for(let i=0;i<20 && !(await page.locator('#memory').textContent()).includes('local');i++) {
    await page.locator('#step').click();
    await page.waitForFunction(()=>!document.getElementById('compile').disabled);
  }
  await page.locator('.static-region summary').click();
  assert.equal(await page.locator('.static-region .object-name').textContent(),'total');
  assert.match(await page.locator('#memory').textContent(),/Global variables \(1\)/);
  assert.doesNotMatch(await page.locator('#memory').textContent(),/\b(cin|cout|endl|_failbit)\b/);
  assert.equal(await page.locator('#unknown-key').isVisible(),false);
  await page.locator('#game-view .memory-panel').screenshot({path:'test-results/user-globals.png'});
  await page.locator('#run').click();
  await page.waitForFunction(()=>document.getElementById('engine-status').textContent==='Finished');
  assert.equal((await page.locator('#output').textContent()).trim(),'15');
  await page.locator('#edit-code').click();
  await page.locator('#editor').fill(outputExample.replace('int total = 12;\n','').replace('total + local','local'));
  await page.locator('#compile').click();
  await page.waitForFunction(()=>!document.getElementById('step').disabled);
  for(let i=0;i<20 && !(await page.locator('#memory').textContent()).includes('local');i++) {
    await page.locator('#step').click();
    await page.waitForFunction(()=>!document.getElementById('compile').disabled);
  }
  assert.equal(await page.locator('.static-region').count(),0);
  assert.doesNotMatch(await page.locator('#memory').textContent(),/\b(cin|cout|endl|_failbit)\b/);
  await page.screenshot({path:'test-results/clean-io-sandbox.png',fullPage:true});
  await page.locator('#guided-tab').click();
  await page.locator('[data-choice="0"]').waitFor();
  {
    const index = L('placement'), steps = lessons[index].steps;
    await page.locator(`[data-lesson="${index}"]`).click();
    for (const [i, step] of steps.slice(0,3).entries()) {
      await page.locator('[data-choice="0"]').click();
      await page.locator(`[data-target="${step.target}"]`).first().click();
      if (i === 0) assert.equal(await page.locator('#memory-key').isVisible(),false,'No key while only one kind is shown');
      if (i === 0) assert.equal(await page.locator('#next').textContent(),'Step forward');
      await page.locator('#next').click();
    }
    assert.equal(await page.locator('#memory-key').isVisible(),true,'The key appears once two kinds are shown');
    await page.locator('[data-choice="0"]').waitFor();
    const before = await page.locator('#memory').innerHTML();
    await page.locator('[data-choice="0"]').click();
    await page.locator(`[data-target="${steps[3].target}"]`).first().click();
    assert.equal(await page.locator('#next').isEnabled(),true);
    assert.ok(await page.locator('.value-cell.changed').count()>0,'The changed object is highlighted');
    assert.equal(await page.locator('.code-line.active.applied').getAttribute('data-line'),String(steps[3].line));
    await page.locator('#step-back').click();
    assert.equal(await page.locator('#next').isDisabled(),true,'Step back undoes the move');
    assert.equal(await page.locator('.code-line.active').getAttribute('data-line'),String(steps[3].line));
    assert.equal(await page.locator('#progress-label').textContent(),`Step 4 of ${steps.length}`);
    assert.equal((await page.locator('#memory').innerHTML()).replace(/drop-wave-\d+/g,''),before.replace(/drop-wave-\d+/g,''));
    await page.keyboard.press('Control+z');
    assert.equal(await page.locator('.code-line.active').getAttribute('data-line'),String(steps[2].line));
    assert.equal(await page.locator('#progress-label').textContent(),`Step 3 of ${steps.length}`);
    await checkConnections(preparedLessons[index].checkpoints[1],'After stepping back twice');
    for (const step of steps.slice(2,4)) {
      await page.locator('[data-choice="0"]').click();
      await page.locator(`[data-target="${step.target}"]`).first().click();
      assert.equal(await page.locator('#next').isEnabled(),true,'Redoing a move works after stepping back');
      await page.locator('#next').click();
    }
    assert.equal(await page.locator('.code-line.active').getAttribute('data-line'),String(steps[4].line));
    await page.locator('[data-lesson="0"]').click();
    await page.locator('[data-choice="0"]').waitFor();
  }
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'test-results/guided-mobile.png',fullPage:true});
  assert.equal(await page.locator('#lesson-path .path-item').count(),lessons.length);
  assert.ok(await page.locator('#lesson-path').evaluate(path=>path.getBoundingClientRect().right<=window.innerWidth));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await page.reload();
  await page.getByRole('button',{name:'Set value: value, 5',exact:true}).waitFor();
  assert.equal(await page.locator('#saved-progress').textContent(),`${lessons.length} of ${lessons.length} objectives complete`);
  assert.deepEqual(errors,[]);
  if (portable) assert.deepEqual(networkRequests, [], 'Portable demo must work offline without network requests');
  console.log('Browser checks passed: login, sign-out, guest, and home layouts; all objectives in both selection orders; static selected destinations, full reset after wrong attempts in either order, cancellation and drag overrides; independent outer cues with one inner highlight per container, selected-sibling suppression, reduced motion, keyboard and native drag; compact arrays and consistent arrows; shared pointers and dangling aliases; Sandbox, diagnostics, output, mobile layout, and saved progress; syntax highlighting, kind-colored tiles, array element names and sizes, pointer cards, lowercase snapshot-derived addresses, guided and Sandbox step back, and offline sync status.');
} finally {await browser.close();}
