import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({
    viewport: { width: 382, height: 678 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  });
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => { window.codexMobileAdaptive = true; });
  await page.route('**/api/account',route=>route.fulfill({json:{type:'chatgpt',initials:'T'}}));
  await page.routeWebSocket('**/ws', ws => {
    ws.onMessage(raw => {
      const { id,method } = JSON.parse(raw);
      const result=method==='account/rateLimits/read'?{rateLimits:{
        primary:{windowDurationMins:10080,usedPercent:0,resetsAt:Date.UTC(2030,10,20,12)/1000}
      }}:{data:[]};
      ws.send(JSON.stringify({ id, type: 'rpc/result', result }));
    });
    ws.send(JSON.stringify({ type: 'bridge/status', status: 'connected' }));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899');
  await page.waitForFunction(() => window.__codexWebuiDebug?.state.connected);
  await page.locator('#composerWeekly').waitFor();
  await page.focus('#prompt');
  // The 382px case also reproduces the reduced height with the keyboard open.
  for (const width of [382, 320, 360, 365, 375, 390, 420, 430, 442, 599, 600, 669, 680, 740, 820]) {
    await page.setViewportSize({ width, height:width===382 ? 290 : 678 });
    await page.waitForFunction(wide=>document.documentElement.classList.contains('mobile-wide')===wide,width>=600);
    for (const newChat of [false,true]) {
      const metrics = await page.evaluate(newChat=>{
        document.querySelector('#composerProjectButton').hidden=!newChat;
        document.querySelector('#composerProjectLabel').textContent='a-really-long-project-name';
        document.querySelector('#contextUsage').hidden=newChat;
        const label=document.querySelector('#modelLabel');
        label.textContent=newChat?'long-example-model-name':'6.3-Astra';
        document.querySelector('#effortLabel').textContent=newChat?'Extra High':'High';
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        const controls=Array.from(document.querySelectorAll(
          '.composer-footer button[data-composer-control], #modeButton, #modelButton, #composerWeekly, #contextUsage'
        )).map(node=>node.getBoundingClientRect()).filter(box=>box.width);
        const send=rect('#sendButton'), row=rect('.composer-footer');
        const weekly=rect('#composerWeekly'),ring=rect('.weekly-badge svg'),value=rect('.weekly-label');
        const buttons=controls.filter(box=>box.width>20);
        return {
          weeklyFits:(newChat||rect('#contextUsage').width>0) && weekly.top>=row.top && weekly.bottom<=row.bottom && ring.width===ring.height &&
            ring.width>=12 && ring.right<value.left && value.right<=weekly.right,
          fits:controls.every((box,i)=>box.left>=row.left && box.right<=row.right+0.1 &&
            (!i || controls[i-1].right<=box.left+0.1)),
          aligned:controls.every(box=>Math.abs(box.top+box.height/2-send.top-send.height/2)<1),
          gap:rect('#modeButton .icon-slot').left-rect('.add-control').right,
          arrowFits:rect('#modelButton .chevron').right<=rect('#modelButton').right+0.1,
          labelFits:label.scrollWidth<=label.clientWidth,
          labelWidth:label.clientWidth,
          minTouch:Math.min(...buttons.map(box=>Math.min(box.width,box.height))),
        };
      },newChat);
      const detail=JSON.stringify({width,newChat,...metrics});
      assert.ok(metrics.fits && metrics.aligned && metrics.arrowFits && metrics.weeklyFits,detail);
      assert.ok(metrics.minTouch>=36 && metrics.gap>=10 && metrics.labelWidth>=20,detail);
      if (!newChat) assert.ok(metrics.labelFits,detail);
    }
  }
  await page.setViewportSize({width:382,height:290});
  const quota=page.locator('#composerWeekly'),details=page.locator('#weeklyDetails');
  await quota.tap();
  await details.waitFor();
  assert.match(await details.innerText(),/100%.*\n.*2030-/);
  const popup=await details.boundingBox();
  assert.ok(popup.x>=0 && popup.x+popup.width<=382 && popup.y>=0 && popup.y+popup.height<290);
  await page.tap('#prompt');
  await details.waitFor({state:'hidden'});
  assert.equal(await page.locator('#prompt').inputValue(),'');
  for (const [button,menu] of [['#modeButton','#permissionMenu'],['#modelButton','#modelMenu']]) {
    await page.tap(button);
    await page.waitForSelector(menu);
    const box=await page.locator(menu).boundingBox();
    assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=382 && box.y+box.height<=290);
    await page.keyboard.press('Escape');
  }
  console.log(`PASS: ${engine.name()} mobile composer spacing, labels and menus`);
} finally {
  await browser.close();
}
