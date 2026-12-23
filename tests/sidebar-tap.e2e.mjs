import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const browser=await chromium.launch(launchOptions());
try {
  const page=await browser.newPage({viewport:{width:390,height:820},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(4500);
  await page.addInitScript(()=>localStorage.setItem('codex-webui-project','/fixture'));
  const threads=['one','two','three'].map(id=>({id,name:id,cwd:'/fixture',status:{type:'idle'}}));
  const reads=[],deleted=[];
  await page.routeWebSocket('**/ws',ws=>{
    ws.onMessage(raw=>{
      const {id,method,params}=JSON.parse(raw);
      let result={data:[]};
      if(method==='thread/delete'){
        deleted.push(params.threadId);
        const index=threads.findIndex(t=>t.id===params.threadId);
        if(index>=0)threads.splice(index,1);
      }
      if(method==='thread/list') result={data:threads};
      if(method==='thread/read'){
        reads.push(params.threadId);
        result={thread:threads.find(t=>t.id===params.threadId)};
      }
      ws.send(JSON.stringify({type:'rpc/result',id,result}));
    });
    ws.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899/');
  const toggle=page.locator('#toggleSidebar');
  await toggle.tap();
  const row=page.locator('.thread-item[data-id=one]');
  await row.waitFor();
  await page.waitForTimeout(350);
  const visibleDelete=page.locator('.thread-item .thread-delete:visible');
  assert.equal(await visibleDelete.count(),0);
  const bounds=await row.boundingBox();
  const cdp=await page.context().newCDPSession(page);
  const touch=(type,offset=0)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:
    [{x:bounds.x+65,y:bounds.y+bounds.height/2+offset}]});
  await touch('touchStart');
  // An incoming event can repaint the list before the finger lifts.
  await page.evaluate(()=>window.__codexWebuiDebug.notify('thread/started',{
    thread:{id:'new',name:'new',cwd:'/fixture',status:{type:'idle'}}
  }));
  await touch('touchEnd');
  await page.waitForTimeout(400);
  assert.deepEqual(reads,['one'],'a single tap must open its original row once even during refresh');
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  await toggle.tap();
  await page.waitForTimeout(350);
  assert.equal(await visibleDelete.count(),1);
  assert.equal(await visibleDelete.evaluate(el=>el.closest('.thread-item').dataset.id),'one');
  await touch('touchStart');
  await touch('touchMove',40);
  await touch('touchEnd');
  await page.waitForTimeout(150);
  assert.deepEqual(reads,['one'],'swipes must not open a thread');
  const second=page.locator('.thread-item[data-id=two]');
  const size=await second.boundingBox();
  await second.tap({position:{x:size.width-20,y:size.height/2}});
  await page.waitForTimeout(250);
  assert.deepEqual(reads,['one','two']);
  await page.fill('#prompt','pending');
  await toggle.tap();
  await second.tap();
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  assert.equal(await page.inputValue('#prompt'),'pending');
  assert.deepEqual(reads,['one','two'],'tapping the active thread must only close the sidebar');
  await toggle.tap();
  await visibleDelete.tap();
  const dialog=page.locator('#deleteThreadDialog');
  await dialog.waitFor();
  assert.match(await dialog.innerText(),/two/);
  await dialog.locator('button[value=cancel]').tap();
  assert.deepEqual(deleted,[]);
  assert.deepEqual(reads,['one','two']);
  await visibleDelete.tap();
  await dialog.locator('button[value=delete]').tap();
  await second.waitFor({state:'detached'});
  assert.deepEqual(deleted,['two']);
  assert.equal(await visibleDelete.count(),0);
  console.log('PASS: single tap, scroll, selected-only delete and confirmation on mock threads');
}finally{await browser.close()}
