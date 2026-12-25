import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:382,height:730},hasTouch:true,isMobile:true});
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => { window.codexMobileAdaptive = true; });
  await page.routeWebSocket('**/ws', socket => {
    socket.onMessage(raw => {
      const {id} = JSON.parse(raw);
      socket.send(JSON.stringify({id,type:'rpc/result',result:{data:[]}}));
    });
    socket.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899/');
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.connected);
  await page.evaluate(()=>{
    document.querySelector('#conversation').innerHTML =
      '<pre style="width:100%;overflow:auto;height:60px">'+'x'.repeat(300)+'</pre><div style="height:1800px"></div>';
  });

  await page.waitForTimeout(400);
  await page.evaluate(()=>document.querySelector('#conversation').scrollTop=0);
  // Chromium supports native touch injection. Other engines can replay
  // the same event sequence on the element under the original contact.
  const cdp = engine === chromium ? await page.context().newCDPSession(page) : null;
  async function touch(type,x,y) {
    const down = type==='touchStart' || type==='touchMove';
    if (cdp) return cdp.send('Input.dispatchTouchEvent',{type,touchPoints:down?[{x,y}]:[]});
    await page.evaluate(({type,x,y,down})=>{
      if(type==='touchStart') window.startElement=document.elementFromPoint(x,y);
      const event=new Event(type.toLowerCase(),{bubbles:true,cancelable:true});
      const point={clientX:x,clientY:y};
      Object.assign(event,{touches:down?[point]:[],changedTouches:[point]});
      window.startElement.dispatchEvent(event);
    },{type,x,y,down});
  }
  async function swipe(x,y,dx,dy=0) {
    await touch('touchStart',x,y);
    for (let i=1;i<=4;i++) await touch('touchMove',x+dx*i/4,y+dy*i/4);
    await touch('touchEnd',x+dx,y+dy);
  }
  const check = async open => {
    const result=await page.evaluate(()=>({
      expanded:document.querySelector('#toggleSidebar').getAttribute('aria-expanded'),
      inert:document.querySelector('.conversation-shell').inert,
      dragging:document.querySelector('#app').classList.contains('sidebar-swiping'),
    }));
    assert.deepEqual(result,{expanded:String(open),inert:open,dragging:false});
  };
  const settled = async open => page.waitForFunction(open=>{
    const r=document.querySelector('#sidebar').getBoundingClientRect();
    return open ? Math.abs(r.left)<1 : r.right<1;
  },open);
  await swipe(120,350,130);
  await check(false);
  await swipe(12,350,34);
  await check(false);
  await settled(false);
  await touch('touchStart',12,320);
  await touch('touchMove',126,323);
  await page.waitForFunction(()=>{
    const r=document.querySelector('#sidebar').getBoundingClientRect();
    return r.left < -20 && r.right > 50;
  });
  await touch('touchCancel',126,323);
  await check(false);
  await settled(false);
  await swipe(12,320,152,8);
  await check(true);
  await settled(true);
  await swipe(220,320,-162);
  await check(false);
  await settled(false);
  await page.emulateMedia({reducedMotion:'reduce'});
  await swipe(22,340,100);
  await check(true);
  await page.locator('#sidebarBackdrop').tap({position:{x:330,y:240}});
  await check(false);
  const code = await page.locator('#conversation pre').boundingBox();
  await swipe(code.x+2,code.y+20,120);
  await check(false);
  await swipe(12,450,80,-180);
  await check(false);
  if(cdp) await page.waitForFunction(()=>document.querySelector('#conversation').scrollTop>0);
  await page.setViewportSize({width:820,height:730});
  await page.waitForSelector('html.mobile-wide');
  await swipe(10,340,140);
  await settled(true);
  const toggle=page.locator('#toggleSidebar');
  assert.equal(await toggle.getAttribute('aria-expanded'),'true');
  await toggle.tap();
  await check(false);
  assert.equal(await page.locator('#sidebar').isVisible(),false);
  await page.setViewportSize({width:382,height:730});
  await page.waitForSelector('html:not(.mobile-wide)');
  await swipe(10,340,140);
  await check(true);
  await page.setViewportSize({width:669,height:820});
  await page.waitForSelector('html.mobile-wide');
  await check(false);
  assert.equal(await page.locator('#sidebar').isVisible(),false);
  await toggle.tap();
  await settled(true);
  assert.equal(await toggle.getAttribute('aria-expanded'),'true');
  console.log('PASS: sidebar swipe, cancellation, scrolling, reduced motion and wide layout',engine.name());
} finally {
  await browser.close();
}
