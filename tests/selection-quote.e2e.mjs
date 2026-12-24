import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOptions } from './browser-runtime.mjs';

const bridge = join(root,'ios/App/Bridge.js');
const native = existsSync(bridge);
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:382,height:678},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(5000);
  const errors = [], sent = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(()=>{
    // Installed builds expose this API to the native selection menu.
    window.webkit={messageHandlers:{mobile:{postMessage(){}}}};
    if(location.protocol.startsWith('http')) localStorage.setItem('codex-webui-locale','zh-CN');
  });
  if (native) await page.addInitScript({path:bridge});
  await page.routeWebSocket('**/ws', socket => {
    socket.onMessage(raw => {
      const {method,id}=JSON.parse(raw);
      if (['turn/start','turn/steer','thread/queue/add'].includes(method)) sent.push(method);
      socket.send(JSON.stringify({type:'rpc/result',id,result:{data:[]}}));
    });
    socket.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899/');
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.connected);
  await page.fill('#prompt','原来的草稿');
  const result = await page.evaluate(()=>{
    const api=window.__codexWebuiDebug;
    api.state.active={id:'test',turns:[]};
    const turn={id:'turn',status:'inProgress',items:[
      {id:'user',type:'userMessage',content:[{type:'text',text:'第一行\n第二行'}]},
      {id:'answer',type:'agentMessage',text:'Hello **world**.'},
    ]};
    api.syncTurnSnapshot(turn);
    const selection=getSelection();
    selection.selectAllChildren(document.querySelector('#conversation .message-text p'));
    const first=window.codexSelection?.prepare();
    const again=window.codexSelection?.prepare();
    api.syncTurnSnapshot(turn);
    api.notify('item/agentMessage/delta',{threadId:'test',turnId:'turn',itemId:'answer',delta:' More.'});
    const selected=selection.toString();
    selection.removeAllRanges();
    return {selected,same:first===again,inserted:window.codexSelection?.insert(first),repeat:window.codexSelection?.insert(first)};
  });
  assert.equal(result.selected,'Hello world.');
  if(native) assert.deepEqual(result,{selected:'Hello world.',same:true,inserted:true,repeat:false});
  await page.waitForFunction(()=>document.querySelector('#conversation .message-text').textContent.includes('More.'));
  assert.equal(await page.locator('#quoteSelection').count(),0);
  if(native){
    assert.equal(await page.inputValue('#prompt'),'原来的草稿\n\n> Hello world.\n\n');
    await page.evaluate(()=>getSelection().selectAllChildren(document.querySelector('.user-message')));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    assert.equal(await page.evaluate(()=>{
      getSelection().removeAllRanges();
      return window.codexSelection.insertCurrent();
    }),true);
    assert.equal(await page.inputValue('#prompt'),'原来的草稿\n\n> Hello world.\n\n> 第一行\n> 第二行\n\n');
    assert.ok(await page.locator('#prompt').evaluate(e=>document.activeElement===e && e.selectionStart===e.value.length));
    assert.equal(await page.evaluate(()=>{
      getSelection().selectAllChildren(document.querySelector('.user-message'));
      const id=window.codexSelection.prepare();
      window.__codexWebuiDebug.startNewTask();
      return window.codexSelection.insert(id);
    }),false);
  }
  assert.deepEqual(sent,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS: selection, streaming updates, menu replay and stale quote',engine.name(), {native});
} finally {
  await browser.close();
}
