import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const portable = process.argv.includes('--portable');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport:{width:1440,height:1000}, offline: portable });
page.setDefaultTimeout(12000);
const errors = [];
const networkRequests = [];
page.on('request', request => { if (/^https?:/.test(request.url())) networkRequests.push(request.url()); });
page.on('pageerror', error => errors.push(error.message));
const lessons = JSON.parse(readFileSync('content/puzzles.json')).lessons;

mkdirSync('test-results', {recursive:true});
try {
  await page.goto(portable ? pathToFileURL(resolve('portable/Memory Mapper.html')).href : 'http://127.0.0.1:4173');
  await page.getByRole('button',{name:'Set value: value, 5',exact:true}).waitFor();
  assert.equal(await page.locator('#program-panel').isVisible(),true);
  assert.equal(await page.locator('.code-line').count(),lessons[0].source.split('\n').length);
  assert.equal(await page.locator('[data-choice][draggable="true"]').count(),4);
  await page.locator('#help').click();
  await page.locator('#help-dialog').waitFor({state:'visible'});
  await page.getByRole('button',{name:'Close instructions',exact:true}).click();
  await page.screenshot({path:'test-results/guided-desktop.png',fullPage:true});
  // Wrong value via actual drag/drop leaves the source marker and memory unchanged.
  await page.getByRole('button',{name:'Set value: value, 6',exact:true}).dragTo(page.locator('.frame-heading'));
  assert.match(await page.locator('#feedback').textContent(),/piece/);
  assert.ok(!(await page.locator('#feedback').textContent()).includes(lessons[0].steps[0].hint));
  assert.equal(await page.locator('#next').isDisabled(),true);
  assert.equal(await page.locator('[data-object]').count(),0);
  await page.locator('#next').click({force:true});
  assert.equal(await page.locator('.code-line.active').getAttribute('data-line'),'6');
  await page.getByRole('button',{name:'Set value: value, 5',exact:true}).click();
  const outlines = page.locator('.target-sweep');
  assert.ok(await outlines.count() >= 3);
  assert.ok(await outlines.evaluateAll(rects=>rects.every(rect=>getComputedStyle(rect).animationName==='drop-target-wave')));
  const beforeDash = await outlines.first().evaluate(rect=>getComputedStyle(rect).strokeDashoffset);
  await page.waitForTimeout(120);
  assert.notEqual(await outlines.first().evaluate(rect=>getComputedStyle(rect).strokeDashoffset),beforeDash);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.ok(await outlines.evaluateAll(rects=>rects.every(rect=>getComputedStyle(rect).animationName==='none')));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.target-wave').first().evaluate(element=>getComputedStyle(element).visibility),'hidden');
  assert.equal(await page.locator('.target-base').first().evaluate(element=>getComputedStyle(element).visibility),'visible');
  assert.ok(await page.locator('.drop-cue').evaluateAll(targets=>targets.every(target=>getComputedStyle(target).borderTopColor==='rgba(0, 0, 0, 0)')));
  await page.getByRole('button',{name:'Set value: value, 5',exact:true}).click();
  await page.locator('[data-target="heap"]').click();
  assert.match(await page.locator('#feedback').textContent(),/destination/);
  assert.equal(await page.locator('#next').isDisabled(),true);
  await page.locator('.frame-heading').click();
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
      for(const target of ['stack','heap']) assert.ok(await page.locator(`[data-target="${target}"]`).evaluate(element=>element.getBoundingClientRect().height>=90));
      assert.equal(await page.locator('#instruction').textContent(),'Update memory for the highlighted line.');
      assert.equal(await page.locator('[data-target="stack"]').count(),1);
      assert.equal(await page.locator('[data-target="heap"]').count(),1);
      if(index===4&&i===4){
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
        await page.getByRole('button',{name:'Clear pointer: pointer numberPtr',exact:true}).click();
        assert.match(await page.locator('#announcement').textContent(),/Clear pointer/);
        assert.ok(!(await page.locator('#announcement').textContent()).includes('nullptr'));
        await page.locator('[data-object]').filter({hasText:'heap value'}).click();
        assert.match(await page.locator('#feedback').textContent(),/does not free the heap integer/);
        await page.locator('#hint').click();
        assert.equal(await page.locator('#hint-text').isVisible(),true);
        await page.locator('[data-object]').filter({hasText:'heap value'}).click();
        assert.equal(await page.locator('#hint-text').isVisible(),false);
        assert.equal(await page.locator('[data-target="heap"]').count(),1);
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/delete-feedback.png',fullPage:true});
      }
      if(index===3&&i===5){
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/pieces-desktop.png',fullPage:true});
      }
      if(index===0&&i===1){
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/drop-targets.png',fullPage:true});
        await page.locator('[data-choice="0"]').click();
        await page.screenshot({path:'test-results/active-drop-targets.png',fullPage:true});
        await page.locator('[data-choice="0"]').dragTo(page.locator('.stack-region .region-title'));
      }else if(index===1&&i===1){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.heap-region .region-title'));
      }else if(index===1&&i===2){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.frame .object-header'));
      }else if(index===1&&i===5){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.frame .object').filter({hasText:'p'}).locator('.object-header'));
      }else if(index===4&&i===4){
        await page.getByRole('button',{name:'Remove value: pointer numberPtr',exact:true}).dragTo(page.locator('.heap-allocation .allocation-heading'));
      }else if(index===3&&i===6){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.array-grid .value-cell').last());
      }else if(index===0&&i===3){
        await page.locator('[data-choice="0"]').dragTo(page.locator('.frame').first().locator('.value-cell').first());
      }else if(index===2&&i===2){
        // Verify native HTML drag/drop as well as click placement.
        await page.locator('[data-choice="0"]').dragTo(page.locator('.frame .object-header').first());
      }else{
        await page.locator('[data-choice="0"]').focus();
        await page.keyboard.press('Enter');
        await page.locator(`[data-target="${step.target}"]`).first().focus();
        await page.keyboard.press('Enter');
      }
      assert.equal(await page.locator('#next').isEnabled(),true,`${lessons[index].id}/${i}`);
      if(index===0&&i===2){
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/frames-desktop.png',fullPage:true});
      }
      if(index===3&&i===5){
        assert.equal(await page.locator('#connections path[marker-end]').count(),1);
        assert.ok(await page.locator('.array-grid .value-cell').evaluateAll(cells=>Math.abs(cells[0].getBoundingClientRect().right-cells[1].getBoundingClientRect().left)<=1),'Array cells must be adjacent');
        assert.equal(await page.locator('.address-label').first().isVisible(),false);
        await page.locator('#toggle-addresses').click();
        assert.equal(await page.locator('.address-label').first().isVisible(),true);
        await page.locator('#toggle-addresses').click();
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/array-desktop.png',fullPage:true});
        await page.setViewportSize({width:390,height:844});
        await page.locator('.memory-panel').screenshot({path:'test-results/array-mobile.png'});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
        await page.setViewportSize({width:1440,height:1000});
      }
      await page.locator('#next').click();
    }
    await page.locator('#completion').waitFor({state:'visible'});
  }
  assert.match(await page.locator('#saved-progress').textContent(),/5 of 5/);
  await page.getByRole('button',{name:'Try in Sandbox',exact:true}).click();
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
  await page.locator('.memory-panel').screenshot({path:'test-results/user-globals.png'});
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
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'test-results/guided-mobile.png',fullPage:true});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await page.reload();
  await page.getByRole('button',{name:'Set value: value, 5',exact:true}).waitFor();
  assert.match(await page.locator('#saved-progress').textContent(),/5 of 5/);
  assert.deepEqual(errors,[]);
  if (portable) assert.deepEqual(networkRequests, [], 'Portable demo must work offline without network requests');
  console.log('Browser checks passed: all five objectives, full source/highlight, plain pieces without action symbols, animated drop targets, reduced motion, deselection, large drop zones, full-region/header drops, consistent mobile grid, renamed lifetime pointers, wrong value/target, help, click/keyboard/drag, editable sandbox, stale source, compile failure, leaks, bounded loops, library storage hidden with user globals preserved, output, mobile layout, saved progress.');
} finally {await browser.close();}
