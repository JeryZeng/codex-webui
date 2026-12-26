import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(launchOptions());
try {
  const page = await browser.newPage({locale:'zh-CN', viewport:{width:375,height:680}});
  page.setDefaultTimeout(6000);
  const errors = [], calls = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem('codex-webui-locale','zh-CN');
    window.captures = 0;
    const capture = async () => {
      window.captures++;
      const track = window.track = {enabled:true, stop() { this.stopped = true; }};
      if (window.hold) await new Promise(resolve => { window.grant = resolve; });
      return {getTracks:() => [track], getAudioTracks:() => [track]};
    };
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:capture}});
    window.RTCPeerConnection = class {
      addTrack() {}
      createDataChannel() { return this.channel = {}; }
      async createOffer() { return {sdp:'test-offer'}; }
      async setLocalDescription() {}
      async setRemoteDescription({sdp}) { if (sdp === 'test-answer') this.channel.onopen(); }
      close() { this.channel.onclose(); }
    };
  });
  const thread = {id:'chat',cwd:'/tmp',status:{type:'idle'},canAcceptDirectInput:true};
  const tail = {id:'tail',type:'userMessage',content:[{type:'text',text:
    '<realtime_delegation>\n  <source>transcript_tail_flush</source>\n  <input>Internal callback</input>\n' +
    '  <transcript_delta>user: 说说看\nassistant: &lt;b&gt;好&lt;/b&gt;</transcript_delta>\n</realtime_delegation>'}]};
  let notify, history = false;
  await page.route('**/api/account', route=>route.fulfill({json:{type:'chatgpt'}}));
  await page.routeWebSocket(/\/ws(?:\?.*)?$/, ws => {
    notify = (method, params) => ws.send(JSON.stringify({type:'codex/notification',payload:{method,params}}));
    ws.onMessage(raw => {
      const {id,method,params} = JSON.parse(raw);
      calls.push({method,params});
      if (method === 'host/voice/start')
        notify('thread/realtime/sdp',{threadId:'chat',sdp:'test-answer'});
      const result = ['thread/start','thread/resume','thread/read'].includes(method) ? {thread:{...thread,turns:[]}} : {data:[]};
      if (history && method === 'thread/turns/list') result.data = [{id:'end',status:'completed',items:[tail]}];
      ws.send(JSON.stringify({type:'rpc/result',id,result}));
    });
    ws.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899');
  await page.waitForFunction(() => window.__codexWebuiDebug?.state.connected);
  await page.evaluate(() => window.__codexWebuiDebug.startNewTask());
  const mic = page.locator('[aria-controls="voicePanel"]:visible');
  await page.fill('#prompt','unsent draft');
  await mic.click();
  assert.equal(await page.evaluate(() => window.captures),0);
  await page.click('#voiceStart');
  await page.waitForSelector('#voicePanel[data-state="live"]');
  assert.equal(await page.inputValue('#prompt'),'unsent draft');
  assert.equal(calls.find(c=>c.method==='host/voice/start').params.threadId,'chat');
  notify('thread/realtime/transcript/delta',{threadId:'other',role:'user',delta:'private'});
  notify('thread/realtime/transcript/delta',{threadId:'chat',role:'user',delta:'开始'});
  notify('thread/realtime/transcript/delta',{threadId:'chat',role:'user',delta:'检查'});
  notify('thread/realtime/transcript/done',{threadId:'chat',role:'assistant',text:'<b>收到</b>'});
  await page.waitForSelector('#voiceReply:visible');
  assert.equal(await page.textContent('#voiceUser'),'开始检查');
  assert.equal(await page.innerHTML('#voiceReply'),'&lt;b&gt;收到&lt;/b&gt;');
  notify('item/completed',{threadId:'chat',turnId:'turn',item:{
    id:'spoken',type:'userMessage',content:[{type:'text',text:
      '<realtime_delegation>\n<input>开始检查</input>\n<transcript_delta>assistant: 附加上下文</transcript_delta>\n</realtime_delegation>'}],
  }});
  assert.equal(await page.textContent('#conversation .user-message'),'开始检查');
  assert.equal(await page.inputValue('#prompt'),'unsent draft');
  const spoken = (id,delta) => ({id,type:'userMessage',content:[{type:'text',text:
    `<realtime_delegation><input>开始检查</input><transcript_delta>${delta}</transcript_delta></realtime_delegation>`}]});
  const callback = spoken('followup','assistant: 准备好了\nuser: 开始检查\nassistant: 完成了');
  const sendItem = (turnId, item) => notify('item/completed',{threadId:'chat',turnId,item});
  sendItem('second',callback);
  sendItem('second',{id:'result',type:'agentMessage',text:'结果正常'});
  const label = page.locator('#conversation .voice-continuation-label');
  assert.equal(await label.textContent(),'语音助手继续处理');
  sendItem('second',callback);
  sendItem('third',spoken('again','assistant: 请确认\nuser: 开始检查'));
  await page.waitForSelector('[data-user-turn-id="third"] .user-message');
  assert.equal(await label.count(),1);
  assert.equal(await page.locator('.voice-continuation .message-actions').count(),0);
  assert.deepEqual(await page.locator('#conversation .user-message').allTextContents(),['开始检查','开始检查']);
  assert.match(await page.textContent('#conversation'),/结果正常/);
  sendItem('typed',{id:'typed',type:'userMessage',content:[{type:'text',text:'开始检查'}]});
  sendItem('new',spoken('new','user: 开始检查\nassistant: 已完成'));
  await page.waitForSelector('[data-user-turn-id="new"] .user-message');
  assert.equal(await label.count(),1);
  const checkTail = async () => {
    const row = page.locator('#conversation .voice-ended');
    await row.waitFor();
    assert.equal(await row.locator('details').evaluate(el => el.open),false);
    assert.equal(await row.locator('.message-actions').count(),0);
    assert.doesNotMatch(await row.textContent(),/Internal callback|realtime_delegation|transcript_tail_flush/);
    await row.locator('summary').click();
    assert.match(await row.innerText(),/说说看/);
    assert.match(await row.innerText(),/Codex.*<b>好<\/b>/);
    assert.equal(await row.locator('b').count(),0);
  };
  sendItem('end',tail);
  await checkTail();
  sendItem('end',tail);
  await page.waitForFunction(() => document.querySelector('.voice-ended details')?.open);
  await page.click('#voiceMute');
  await page.click('#voiceSound');
  assert.ok(await page.evaluate(() => !track.enabled && document.querySelector('#voiceAudio').muted));
  await page.click('#voiceEnd');
  assert.ok(await page.evaluate(() => track.stopped));
  assert.equal(await page.textContent('#voiceUser'),'');
  await page.setViewportSize({width:1280,height:800});
  await mic.click();
  await page.click('#voiceStart');
  await page.waitForSelector('#voicePanel[data-state="live"]');
  await page.evaluate(() => window.__codexWebuiDebug.startNewTask());
  assert.ok(await page.evaluate(() => track.stopped));
  await page.evaluate(() => { window.hold = true; });
  await mic.click();
  await page.click('#voiceStart');
  await page.click('#voiceEnd');
  await page.evaluate(() => window.grant());
  await page.waitForFunction(() => track.stopped);
  assert.equal(calls.filter(c=>c.method==='host/voice/start').length,2);
  assert.equal(calls.filter(c=>c.method==='host/voice/stop').length,2);
  assert.equal(calls.filter(c=>c.method.startsWith('turn/')).length,0);
  const fallbackCalls = [];
  await page.route(url => url.pathname === '/api/rpc', route => {
    const {id,method} = route.request().postDataJSON();
    fallbackCalls.push({method, runtime:new URL(route.request().url()).searchParams.get('runtime')});
    const result = ['thread/start','thread/resume','thread/read'].includes(method)
      ? {thread:{...thread,turns:[]}} : {data:[]};
    return route.fulfill({json:{type:'rpc/result',id,result}});
  });
  const dropSocket = async () => {
    await page.evaluate(() => {
      window.EventSource = class {
        constructor() {
          queueMicrotask(() => this.onmessage({data:JSON.stringify({type:'bridge/status',status:'connected'})}));
        }
        close() {}
      };
      window.__codexWebuiDebug.state.ws.close();
    });
    await page.waitForFunction(() => {
      const state = window.__codexWebuiDebug.state;
      return state.transport === 'sse' && state.connected && !state.ws;
    });
  };
  await dropSocket();
  await mic.click();
  assert.match(await page.textContent('#toast'), /WebSocket/);
  assert.ok(await page.isHidden('#voicePanel'));
  // Model the App's separate socket and overlay surviving document changes.
  const actions = [];
  let active;
  await page.exposeFunction('voiceBridge', message => {
    if (message.action === 'sync') return active || {};
    actions.push(message);
    if (message.action === 'start') active = {id:message.id,status:'connecting'};
    return true;
  });
  await page.addInitScript(() => {
    Object.defineProperty(window,'webkit',{value:{messageHandlers:{codexVoice:{postMessage:window.voiceBridge}}}});
  });
  const home = page.url();
  await page.route(url => url.pathname === '/', async route => {
    const response = await route.fetch({url:home});
    const runtime = new URL(route.request().url()).searchParams.get('runtime') || 'wsl';
    const body = (await response.text()).replace(/(<meta name="webui-config" content=")([^"]+)/, (_, head, raw) => {
      const config = JSON.parse(decodeURIComponent(raw));
      return head + encodeURIComponent(JSON.stringify({...config,runtime,hasWindows:true}));
    });
    await route.fulfill({response,body});
  });
  const waitReady = () => page.waitForFunction(() => window.__codexWebuiDebug?.state.connected);
  await page.reload();
  await waitReady();
  await page.evaluate(() => window.__codexWebuiDebug.startNewTask());
  await page.fill('#prompt','native draft');
  await mic.click();
  await page.click('#voiceStart');
  await page.waitForSelector('#voicePanel',{state:'hidden'});
  assert.equal(actions.length,1);
  assert.equal(actions[0].action,'start');
  assert.equal(actions[0].threadId,'chat');
  assert.equal(actions[0].runtime,'wsl');
  assert.match(actions[0].target,/WSL/);
  assert.match(actions[0].callTitle,/ · WSL$/);
  assert.doesNotMatch(actions[0].callTitle,/Full access|完全访问/);
  assert.ok(actions[0].settings);
  assert.equal(await page.inputValue('#prompt'),'native draft');
  assert.equal(await page.evaluate(() => window.captures),0);
  await page.evaluate(() => window.__codexWebuiDebug.startNewTask());
  await mic.click();
  await page.goto(home + '?runtime=windows');
  await waitReady();
  assert.equal(await page.evaluate(() => window.__codexWebuiDebug.state.config.runtime),'windows');
  await mic.click();
  await page.waitForFunction(() => document.getElementById('voicePanel').hidden);
  assert.deepEqual(actions.map(m => m.action),['start','toggle','toggle']);
  assert.ok(actions.every(m => m.id === active.id));
  history = true;
  await page.evaluate(() => window.codexMobileOpen({threadId:'chat',voice:true}));
  await page.waitForFunction(() => window.__codexWebuiDebug?.state.config.runtime === 'wsl' &&
    window.__codexWebuiDebug.state.active?.id === 'chat');
  assert.equal(actions.length,3);
  await checkTail();
  await page.evaluate(id => window.dispatchEvent(new CustomEvent('codex-voice',{detail:{id,status:'ended'}})),active.id);
  active = undefined;
  await mic.click();
  assert.ok(await page.isVisible('#voiceStart'));
  await page.goto(home + '?runtime=windows');
  await waitReady();
  await dropSocket();
  await page.evaluate(() => window.__codexWebuiDebug.startNewTask());
  await mic.click();
  await page.click('#voiceStart');
  await page.waitForSelector('#voicePanel',{state:'hidden'});
  assert.equal(actions.length,4);
  assert.equal(actions[3].action,'start');
  assert.equal(actions[3].runtime,'windows');
  assert.equal(actions[3].threadId,'chat');
  assert.ok(fallbackCalls.some(c=>c.method==='thread/start' && c.runtime==='windows'));
  assert.ok(!fallbackCalls.some(c=>c.method?.startsWith('host/voice/')));
  assert.equal(await page.evaluate(() => window.captures),0);
  assert.equal(calls.filter(c=>c.method==='host/voice/start').length,2);
  assert.deepEqual(errors,[]);
  console.log('PASS native call persistence, voice controls, draft preservation, scoped captions, navigation and late permission cleanup');
} finally {
  await browser.close();
}
