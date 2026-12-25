import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const browser = await chromium.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:1366,height:800},locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  page.setDefaultTimeout(6000);
  const errors = [], calls = [];
  const tasks = [{id:'1'.repeat(32),title:'Example <b>',schedule_status:'active',is_enabled:true,updated_at:'1',
    prompt:'Original instructions',schedule:'RRULE:FREQ=DAILY;INTERVAL=3',next_run_time:'2099-01-02T03:00:00Z'}];
  let available = true;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/account*',route=>route.fulfill({json:{type:'unknown'}}));
  await page.routeWebSocket('**/ws',ws=>{
    ws.onMessage(raw=>{
      const {id,method,params}=JSON.parse(raw);
      let result = {data:[]};
      if (method.startsWith('host/automation/')) {
        calls.push({method,params});
        if (!available) return ws.send(JSON.stringify({type:'rpc/error',id,error:'unavailable'}));
        const task = tasks.find(item=>item.id===params.id);
        if (method.endsWith('/list')) result={tasks:tasks.map(({prompt,...summary})=>summary)};
        if (method.endsWith('/details')) result=task;
        if (method.endsWith('/update')) {
          if (params.prompt) task.prompt=params.prompt;
          if (typeof params.enabled==='boolean') {
            task.is_enabled=params.enabled;
            task.schedule_status=params.enabled?'active':'paused';
          }
          task.updated_at=String(+task.updated_at+1);
          result=task;
        }
        if (method.endsWith('/create')) {
          result={id:'Automation_'+'2'.repeat(32),title:params.title,prompt:params.prompt,
            schedule_status:'active',is_enabled:true,updated_at:'1'};
          tasks.push(result);
        }
      }
      ws.send(JSON.stringify({type:'rpc/result',id,result}));
    });
    ws.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL||'http://127.0.0.1:8899');
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.connected);
  assert.equal(calls.length,0);
  await page.click('#toggleSummaryPanel');
  const card = page.locator('#scheduleList article').first();
  await card.getByText('Example <b>').waitFor();
  assert.match(await card.innerText(),/2099-01-02 11:00/);
  assert.equal(await card.locator('b').count(),0);
  await card.getByText('暂停任务').click();
  await page.click('#scheduleCancel');
  assert.equal(calls.length,1);
  await card.getByText('暂停任务').click();
  await page.click('#scheduleSubmit');
  await card.getByText('已暂停').waitFor();
  await card.getByText('恢复任务').click();
  await page.click('#scheduleSubmit');
  await card.getByText('已启用').waitFor();
  assert.deepEqual(calls.filter(c=>c.method.endsWith('/update')).map(c=>c.params.enabled),[false,true]);
  await card.getByText('编辑').click();
  await page.locator('#schedulePrompt').waitFor();
  assert.equal(await page.inputValue('#schedulePrompt'),'Original instructions');
  assert.ok(await page.isHidden('#scheduleTiming'));
  await page.fill('#schedulePrompt','Updated instructions');
  await page.click('#scheduleSubmit');
  await page.locator('#scheduleDialog').waitFor({state:'hidden'});
  assert.deepEqual(calls.findLast(c=>c.method.endsWith('/update')).params,
    {id:tasks[0].id,updatedAt:'3',prompt:'Updated instructions',confirmed:true});
  await card.getByText('编辑').click();
  await page.check('#scheduleReplace');
  await page.selectOption('#scheduleRepeat','daily');
  await page.fill('#scheduleStart','2099-01-02T10:45');
  await page.click('#scheduleSubmit');
  await page.locator('#scheduleDialog').waitFor({state:'hidden'});
  assert.deepEqual(calls.findLast(c=>c.method.endsWith('/update')).params,
    {id:tasks[0].id,updatedAt:'4',confirmed:true,timing:{repeat:'daily',start:'2099-01-02T10:45',zone:'Asia/Shanghai'}});
  await page.setViewportSize({width:360,height:670});
  await page.click('#scheduleNew');
  assert.ok(await page.isHidden('#scheduleChange'));
  assert.equal(await page.inputValue('#scheduleZone'),'Asia/Shanghai');
  assert.ok(await page.locator('#scheduleDialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.fill('#scheduleTitle','每周测试');
  await page.fill('#schedulePrompt','准备摘要');
  await page.selectOption('#scheduleRepeat','weekly');
  await page.fill('#scheduleStart','2099-01-02T09:30');
  await page.click('#scheduleSubmit');
  await page.locator('#scheduleList').getByText('每周测试').waitFor();
  assert.deepEqual(calls.find(c=>c.method.endsWith('/create')).params,
    {confirmed:true,title:'每周测试',prompt:'准备摘要',timing:{start:'2099-01-02T09:30',zone:'Asia/Shanghai',repeat:'weekly'}});
  available=false;
  await page.click('#scheduleRefresh');
  await page.locator('#scheduleMessage').getByText(/无法读取/).waitFor();
  assert.equal(await page.locator('#scheduleList article').count(),0);
  assert.ok(await page.isDisabled('#scheduleNew'));
  assert.deepEqual(errors,[]);
  console.log('PASS scheduled tasks, status changes, prompt-only edit, creation and unavailable state');
} finally { await browser.close(); }
