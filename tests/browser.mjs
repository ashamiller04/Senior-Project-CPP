import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport:{width:1440,height:1000} });
page.setDefaultTimeout(12000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const lessons = JSON.parse(readFileSync('content/puzzles.json')).lessons;
const pieceName = label => /^delete\[\]/.test(label) ? `Free an array: through ${label.slice(9)}` : /^delete /.test(label) ? `Free one value: through ${label.slice(7)}` : /= nullptr$/.test(label) ? `Point to nothing: ${label.split(' =')[0]}` : label;
mkdirSync('test-results', {recursive:true});
try {
  await page.goto('http://127.0.0.1:4173');
  await page.getByRole('button',{name:'value = 5',exact:true}).waitFor();
  assert.equal(await page.locator('#program-panel').isVisible(),true);
  assert.equal(await page.locator('.code-line').count(),lessons[0].source.split('\n').length);
  assert.equal(await page.locator('[data-choice][draggable="true"]').count(),4);
  await page.locator('#help').click();
  await page.locator('#help-dialog').waitFor({state:'visible'});
  await page.getByRole('button',{name:'Close instructions',exact:true}).click();
  await page.screenshot({path:'test-results/guided-desktop.png',fullPage:true});
  // Wrong value via actual drag/drop leaves the source marker and memory unchanged.
  await page.getByRole('button',{name:'value = 6',exact:true}).dragTo(page.locator('[data-target="frame:main"]'));
  assert.match(await page.locator('#feedback').textContent(),/piece/);
  assert.ok(!(await page.locator('#feedback').textContent()).includes(lessons[0].steps[0].hint));
  assert.equal(await page.locator('#next').isDisabled(),true);
  assert.equal(await page.locator('[data-object]').count(),0);
  await page.locator('#next').click({force:true});
  assert.equal(await page.locator('.code-line.active').getAttribute('data-line'),'6');
  await page.getByRole('button',{name:'value = 5',exact:true}).click();
  await page.locator('[data-target="heap"]').click();
  assert.match(await page.locator('#feedback').textContent(),/destination/);
  assert.equal(await page.locator('#next').isDisabled(),true);
  await page.getByRole('button',{name:'main() frame',exact:true}).click();
  assert.equal(await page.locator('#next').isEnabled(),true);
  await page.locator('#next').click();
  for (let index=0;index<lessons.length;index++) {
    await page.locator(`[data-lesson="${index}"]`).click();
    for (const [i,step] of lessons[index].steps.entries()) {
      await page.getByRole('button',{name:pieceName(step.choices[0]),exact:true}).waitFor();
      assert.equal(await page.locator('#program-panel').isVisible(),true);
      assert.equal(await page.locator('.code-line.active').getAttribute('data-line'),String(step.line));
      assert.equal(await page.locator('[data-choice]').count(),4);
      assert.equal(await page.locator('#instruction').textContent(),'Update memory for the highlighted line.');
      assert.equal(await page.locator('[data-target="stack"]').count(),1);
      assert.equal(await page.locator('[data-target="heap"]').count(),1);
      if(index===4&&i===4){
        await page.locator('#memory-title').click();
        await page.screenshot({path:'test-results/delete-step.png',fullPage:true});
        await page.getByRole('button',{name:'Point to nothing: kept',exact:true}).click();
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
      if(index===4&&i===4){
        await page.getByRole('button',{name:'Free one value: through kept',exact:true}).dragTo(page.locator('.heap-allocation .allocation-heading'));
      }else if(index===3&&i===6){
        await page.getByRole('button',{name:pieceName(step.choices[0]),exact:true}).dragTo(page.locator('.array-grid .value-cell').last());
      }else if(index===0&&i===3){
        await page.getByRole('button',{name:step.choices[0],exact:true}).dragTo(page.locator('.frame').first().locator('.value-cell').first());
      }else if(index===2&&i===2){
        // Verify native HTML drag/drop as well as click placement.
        await page.getByRole('button',{name:pieceName(step.choices[0]),exact:true}).dragTo(page.locator(`[data-target="${step.target}"]`).first());
      }else{
        await page.getByRole('button',{name:pieceName(step.choices[0]),exact:true}).focus();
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
  await page.locator('#guided-tab').click();
  await page.getByRole('button',{name:lessons[4].steps[0].choices[0],exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'test-results/guided-mobile.png',fullPage:true});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await page.reload();
  await page.getByRole('button',{name:'value = 5',exact:true}).waitFor();
  assert.match(await page.locator('#saved-progress').textContent(),/5 of 5/);
  assert.deepEqual(errors,[]);
  console.log('Browser checks passed: all five objectives, full source/highlight, four-piece trays, wrong value/target, help, click/keyboard/drag, editable sandbox, stale source, compile failure, leaks, bounded loops, mobile layout, saved progress.');
} finally {await browser.close();}
