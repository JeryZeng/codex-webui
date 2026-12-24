import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:382,height:678},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    window.codexMobileAdaptive = true;
    window.webkit = {messageHandlers:{mobile:{postMessage(data){
      if(data.kind==='ready')window.ready = true;
      if(data.kind==='active')window.visibleThread = data.threadId;
    }}}};
    if(location.protocol.startsWith('http'))localStorage.setItem('codex-webui-active-thread','previous');
  });
  const threads = ['previous','target','retry','slow'].map(id=>({
    id,name:'Chat '+id,cwd:'/example',status:{type:'idle'},updatedAt:10,
  }));
  let fail = true;
  const held = new Map();
  let status;
  await page.routeWebSocket('**/ws',socket=>{
    socket.onMessage(raw=>{
      const {method,id,params} = JSON.parse(raw);
      const reply = result=>socket.send(JSON.stringify({type:'rpc/result',id,result}));
      const thread = threads.find(item=>item.id===params?.threadId);
      if(method==='thread/list')return reply({data:threads});
      if(method==='thread/read'){
        if(thread.id==='retry' && fail){
          fail=false;
          return socket.send(JSON.stringify({type:'rpc/error',id,error:'Temporary failure'}));
        }
        if(['previous','slow'].includes(thread.id)){
          held.set(thread.id,()=>reply({thread}));
          return;
        }
        return reply({thread});
      }
      if(method==='thread/turns/list')return reply({data:[{
        id:'turn-'+thread.id,status:'completed',itemsView:'full',
        items:[{id:'reply-'+thread.id,type:'agentMessage',text:'Reply '+thread.id}],
      }]});
      if(method==='thread/resume')return reply({thread});
      reply({data:[]});
    });
    status = value=>socket.send(JSON.stringify({type:'bridge/status',status:value}));
    status('connected');
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899/');
  const open = id=>page.evaluate(threadId=>window.codexMobileOpen({threadId,turnId:'turn-'+threadId}),id);
  const visible = async id=>{
    assert.equal(await page.evaluate(()=>window.visibleThread),id);
    assert.equal(await page.locator('.thread-item.active').getAttribute('data-id'),id);
    assert.equal(await page.locator('#conversation .message-text').first().innerText(),'Reply '+id);
    assert.equal(await page.evaluate(()=>localStorage.getItem('codex-webui-active-thread')),id);
    assert.equal(await page.locator('dialog[open], body.mobile-sidebar-open').count(),0);
  };
  await page.locator('.thread-item[data-id="target"]').waitFor({state:'attached'});
  await page.evaluate(()=>document.querySelector('#filePreview').showModal());
  assert.equal(await open('target'),true);
  held.get('previous')();
  await page.waitForFunction(()=>window.ready);
  await visible('target');
  assert.equal(await open('retry'),false);
  assert.equal(await open('retry'),true);
  await visible('retry');
  const older = open('slow');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active?.id==='slow');
  assert.equal(await open('target'),true);
  held.get('slow')();
  assert.equal(await older,false);
  await visible('target');
  status('disconnected');
  await page.waitForFunction(()=>!window.__codexWebuiDebug.state.connected);
  assert.equal(await open('retry'),false);
  status('connected');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.connected);
  assert.equal(await open('retry'),true);
  await visible('retry');
  assert.deepEqual(errors,[]);
  console.log('PASS: notification during restore, retry, newer tap and reconnect',engine.name());
} finally {
  await browser.close();
}
