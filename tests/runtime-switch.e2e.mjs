import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

// Run against an opted-in test instance. Neither agent receives a write.
const engine=process.env.BROWSER==='webkit'?webkit:chromium;
const base=process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899';
const browser=await engine.launch(launchOptions());
try {
  const page=await browser.newPage({viewport:{width:382,height:710},isMobile:true,hasTouch:true});
  const store=new Map(), errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.exposeFunction('draft',({key,value})=>{
    if(value===undefined)return store.get(key)||'';
    store.set(key,value);
  });
  await page.addInitScript(sse=>{
    if(sse)window.WebSocket=undefined;
    window.codexMobileAdaptive=true;
    window.webkit={messageHandlers:{
      codexDrafts:{postMessage:window.draft},
      mobile:{postMessage:event=>{if(event.kind==='ready')window.ready=true}},
    }};
  },process.env.SSE==='1');
  const ready=runtime=>page.waitForFunction(runtime=>window.ready &&
    window.__codexWebuiDebug.state.config.runtime===runtime,runtime);
  const select=async runtime=>{
    await page.tap('#productModeButton');
    const icons=await page.locator('#runtimeMenu > button[data-runtime] svg').evaluateAll(nodes=>nodes.map(node=>{
      const {x,width,height}=node.getBoundingClientRect();
      return {x,width,height};
    }));
    assert.equal(icons.length,2);
    assert.deepEqual(icons[0],icons[1]);
    assert.equal(icons[1].width,16);
    assert.equal(await page.locator('[data-runtime="windows"] path').evaluate(el=>getComputedStyle(el).stroke),'none');
    await page.tap('[data-runtime="'+runtime+'"]');
    await ready(runtime);
  };
  await page.goto(base);
  await ready('wsl');
  await page.fill('#prompt','Linux draft');
  await select('windows');
  assert.equal(await page.inputValue('#prompt'),'');
  await page.fill('#prompt','Windows draft');
  await select('wsl');
  await page.waitForFunction(()=>document.querySelector('#prompt').value==='Linux draft');
  await select('windows');
  await page.waitForFunction(()=>document.querySelector('#prompt').value==='Windows draft');
  await page.evaluate(()=>localStorage.clear());
  await page.goto(base);
  await ready('windows');
  await page.waitForFunction(()=>document.querySelector('#prompt').value==='Windows draft');
  await page.evaluate(()=>{void window.codexMobileOpen({threadId:'linux-thread'})});
  await ready('wsl');
  await page.evaluate(()=>{void window.codexMobileOpen({threadId:'win_test-thread'})});
  await ready('windows');
  // When the fixture provides SSH + Docker, also exercise the two remote
  // scopes. Opt in explicitly to avoid contacting a developer's own hosts.
  if(process.env.TEST_REMOTE_RUNTIMES==='1'){
    const [server]=await page.evaluate(()=>window.__codexWebuiDebug.state.config.remotes);
    const host=server.environments.find(env=>!env.docker);
    const container=server.environments.find(env=>env.docker);
    await page.tap('#productModeButton');
    await page.tap('#manageRemotes');
    await page.locator('#remoteSettings .server-name').first().waitFor();
    await page.tap('#remoteSettings header button');
    await select(host.id);
    await page.fill('#prompt','SSH draft');
    await select(container.id);
    assert.equal(await page.inputValue('#prompt'),'');
    await page.fill('#prompt','Docker draft');
    await page.evaluate(()=>localStorage.clear());
    await page.goto(base);
    await ready(container.id);
    await page.waitForFunction(()=>document.querySelector('#prompt').value==='Docker draft');
    await page.evaluate(id=>{void window.codexMobileOpen({threadId:id+'_test-thread'})},host.id);
    await ready(host.id);
    await page.waitForFunction(()=>document.querySelector('#prompt').value==='SSH draft');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),'runtime menu, draft isolation, native restore and push switching');
} finally {
  await browser.close();
}
