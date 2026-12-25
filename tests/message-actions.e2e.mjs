import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(launchOptions());
try {
  for (const touch of [false,true]) {
    const page = await browser.newPage({ viewport:{width:touch ? 390 : 1320,height:820}, hasTouch:touch, isMobile:touch });
    page.setDefaultTimeout(5000);
    const errors = [], writes = [];
    page.on('pageerror', error => errors.push(error.message));
    const image = {type:'image',url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
    const message = id => ({id:'u'+id,type:'userMessage',content:[image,{type:'text',text:id === 'one'
      ? '<realtime_delegation><input>message one</input><transcript_delta>assistant: private context</transcript_delta></realtime_delegation>'
      : 'message '+id}]});
    const turn = id => ({id, status:'completed',startedAt:1700000000,items:[
      message(id),{id:'a'+id,type:'agentMessage',text:'reply'},message('steer'+id),
    ]});
    let turns = [turn('two'),turn('one')], stale = true;
    await page.addInitScript(() => {
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{ window.copied=value; }}});
    });
    await page.routeWebSocket('**/ws', socket => {
      socket.onMessage(raw => {
        const {id,method,params} = JSON.parse(raw);
        const reply = result => socket.send(JSON.stringify({type:'rpc/result',id,result}));
        const error = () => socket.send(JSON.stringify({type:'rpc/error',id,error:'Conversation changed. Refresh and try again.'}));
        if (method === 'thread/list') return reply({data:[{id:'history'}]});
        if (method === 'thread/read') return reply({thread:{id:'history',status:{type:'idle'}}});
        if (method === 'thread/turns/list') return reply({data:turns});
        if (method === 'host/thread/revertPreview') return reply({lastTurnId:'two', count:2});
        if (method === 'host/thread/revert') {
          writes.push(params);
          if (stale) { stale = false; return error(); }
          turns = [];
          return reply({threadId:'history'});
        }
        if (method === 'turn/start') { writes.push(params); return error(); }
        reply({data:[]});
      });
      socket.send(JSON.stringify({type:'bridge/status',status:'connected'}));
    });
    await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899');
    await page.waitForFunction(()=>window.__codexWebuiDebug?.state.threads.length);
    await page.evaluate(()=>window.__codexWebuiDebug.openThread('history'));
    const prompt = page.locator('#prompt'), bubble = page.locator('.user-turn').first();
    const bar = bubble.locator('.message-actions');
    assert.equal(await bubble.locator('.user-message').textContent(),'message one');
    await page.mouse.move(0,0);
    await page.waitForFunction(value => getComputedStyle(document.querySelector('.message-actions')).opacity === value, touch ? '1' : '0');
    assert.equal(await bubble.locator('time').isVisible(),true);
    assert.equal(await page.locator('.turn-event-stream [data-action=edit]').count(),0);
    if (!touch) await bubble.hover();
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('.message-actions')).opacity === '1');
    await bar.locator('[data-action=copy]').click();
    assert.equal(await page.evaluate(()=>window.copied),'message one');
    if (!touch) {
      await page.mouse.move(0,0);
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('.message-actions')).opacity === '0');
      await page.keyboard.press('Tab');
      if (await bar.evaluate(el=>el.contains(document.activeElement)))
        await page.waitForFunction(()=>getComputedStyle(document.querySelector('.message-actions')).opacity === '1');
    }
    await prompt.fill('prior draft');
    if (!touch) await bubble.hover();
    await bar.locator('[data-action=edit]').click();
    assert.equal(await prompt.inputValue(),'message one');
    assert.equal(await page.locator('#composerImages img').count(),1);
    await page.click('#editingMessage button');
    await page.waitForFunction(()=>document.querySelector('#prompt').value==='prior draft');
    if (!touch) await bubble.hover();
    await bar.locator('[data-action=edit]').click();
    await prompt.fill('edited');
    await page.click('#sendButton');
    await page.click('#historyDialog [value=cancel]');
    assert.equal(writes.length,0);
    await page.click('#sendButton');
    await page.click('#historyDialog .danger');
    await page.locator('#toast.show').waitFor();
    assert.equal(await prompt.inputValue(),'edited');
    assert.equal(await page.locator('.user-turn').count(),4);
    await page.click('#sendButton');
    await page.click('#historyDialog .danger');
    await page.waitForFunction(()=>document.querySelector('#prompt').value==='prior draft\n\nedited');
    assert.deepEqual(writes[0],{threadId:'history',turnId:'one',lastTurnId:'two',count:2});
    assert.deepEqual(writes[2].input,[image,{type:'text',text:'edited'}]);
    assert.equal(writes.length,3);
    assert.equal(await page.locator('#editingMessage').isVisible(),false);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('PASS: history actions, hover/touch, images, drafts, stale confirmation and failed resend');
} finally { await browser.close(); }
