import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const engine = process.env.BROWSER==='webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:360,height:680},isMobile:true,hasTouch:true,locale:'en-US'});
  page.setDefaultTimeout(6500);
  const task = {id:'Automation_'+'b'.repeat(32),title:'Demo',schedule_status:'active',is_enabled:true,updated_at:'1'};
  const reference = '\uE200genui\uE202'+JSON.stringify({display_automation:{automation_id:task.id}})+'\uE201';
  const thread = {id:'example',name:'Example',cwd:'/example',status:{type:'idle'}};
  const items = [
    {type:'mcpToolCall',id:'a',server:'codex_apps',tool:'automations.create',status:'completed',
      result:{structuredContent:{structuredContent:{automation:task}}}},
    {type:'agentMessage',id:'answer',phase:'final_answer',text:reference},
  ];
  const pauses=[];
  await page.route('**/api/account*',route=>route.fulfill({json:{type:'unknown'}}));
  await page.routeWebSocket('**/ws',ws=>{
    ws.onMessage(raw=>{
      const {id,method,params}=JSON.parse(raw);
      const replies={
        'thread/list':{data:[thread]},
        'thread/read':{thread},
        'thread/turns/list':{data:[{id:'turn',status:'completed',items}]},
        'host/automation/read':task,
      };
      if(method==='host/automation/pause'){
        pauses.push(params);
        task.schedule_status='paused';
        task.is_enabled=false;
        replies[method]=task;
      }
      ws.send(JSON.stringify({type:'rpc/result',id,result:replies[method]||{data:[]}}));
    });
    ws.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL||'http://127.0.0.1:8899');
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.connected);
  await page.evaluate(()=>window.__codexWebuiDebug.openThread('example'));
  const card=page.locator('.turn-final-slot .automation-card');
  const pause=card.getByRole('button',{name:'Pause task'});
  await pause.tap();
  await page.locator('.automation-confirm').getByText('Cancel').tap();
  assert.equal(pauses.length,0);
  await pause.tap();
  await page.locator('.automation-confirm').getByText('Confirm pause').tap();
  await card.getByText(/Task paused/).waitFor();
  assert.equal(await card.locator('button').count(),0);
  assert.deepEqual(pauses,[{turnId:'turn',id:task.id,title:task.title,updatedAt:'1',confirmed:true}]);
  console.log('PASS',engine.name(),'confirmation, cancellation and paused state with mock scheduler');
} finally { await browser.close(); }
