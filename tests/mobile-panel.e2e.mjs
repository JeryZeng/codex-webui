import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:820,height:700},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(6000);
  const store = new Map();
  await page.exposeFunction('draft', ({key,value}) => {
    if (value === undefined) return store.get(key) || '';
    store.set(key,value);
    return '';
  });
  await page.addInitScript(() => {
    window.codexMobileAdaptive = true;
    window.webkit = {messageHandlers:{codexDrafts:{postMessage:window.draft}}};
  });
  await page.routeWebSocket('**/ws', socket => {
    socket.onMessage(raw => {
      const {id} = JSON.parse(raw);
      socket.send(JSON.stringify({id,type:'rpc/result',result:{data:[]}}));
    });
    socket.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  const panel = page.locator('#sidePanel'), grip = page.locator('#resizeSidePanel');
  const check = async width => {
    await page.waitForFunction(width => {
      const el = document.querySelector('#sidePanel');
      return Math.abs(el.offsetWidth-width)<=1 && Math.abs(el.getBoundingClientRect().right-innerWidth)<1;
    }, width);
    assert(await grip.isVisible());
    assert(await panel.evaluate(el => el.scrollWidth <= el.offsetWidth));
  };
  const open = async () => {
    await page.waitForSelector('html.mobile-adaptive');
    await page.tap('#toggleSidePanel');
  };
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899');
  await open();
  await check(328);
  const {x,y} = await grip.boundingBox();
  await page.mouse.move(x+20,y+20);
  await page.mouse.down();
  await page.mouse.move(x-80,y+20,{steps:8});
  await page.mouse.up();
  await check(428);
  await page.setViewportSize({width:382,height:688});
  await check(313);
  await grip.press('ArrowLeft');
  await check(337);
  await page.setViewportSize({width:820,height:700});
  await check(428);
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  await open();
  await check(428);
  await grip.tap();
  await check(328);
  await page.setViewportSize({width:382,height:688});
  await check(337);
  await grip.tap();
  await check(313);
  await page.tap('#closeSidePanel');
  await panel.waitFor({state:'hidden'});
  console.log('PASS',engine.name(),'panel size, drag, reset, fold and native persistence');
} finally {
  await browser.close();
}
