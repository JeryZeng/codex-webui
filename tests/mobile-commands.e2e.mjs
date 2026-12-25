import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium,webkit} from 'playwright';
import {launchOptions,root} from './browser-runtime.mjs';

const engine=process.env.BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(launchOptions());
try {
  const page=await browser.newPage({viewport:{width:382,height:287},deviceScaleFactor:3,isMobile:true,hasTouch:true,timezoneId:'Asia/Shanghai'});
  page.setDefaultTimeout(5000);
  const errors=[],actions=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.codexMobileAdaptive=true});
  const bridge=join(root,'ios/App/Bridge.js');
  if(existsSync(bridge))await page.addInitScript({path:bridge});
  const thread={id:'old',name:'Previous',cwd:'/example',status:{type:'idle'},canAcceptDirectInput:true};
  const agent={id:'worker',parentThreadId:'old',agentNickname:'Worker',cwd:'/example',status:{type:'active'},
    source:{subAgent:{thread_spawn:{agent_path:'/root/worker'}}}};
  let agents=[];
  let limits={primary:{windowDurationMins:10080,usedPercent:30,resetsAt:null}};
  let holdUsage=false, releaseUsage;
  let accountType='chatgpt';
  await page.route('**/api/account*',route=>route.fulfill({json:{type:accountType,initials:'T'}}));
  await page.routeWebSocket('**/ws',ws=>{
    ws.onMessage(raw=>{
      const {id,method,params}=JSON.parse(raw);
      const results={
        'account/rateLimits/read':{rateLimitsByLimitId:{codex:limits}},
        'thread/list':{data:params?.ancestorThreadId==='old'?agents:[thread]},
        'thread/read':{thread:params?.threadId===agent.id?agent:{...thread,id:params?.threadId,
          tokenUsage:{modelContextWindow:200000,last:{totalTokens:80000}}}},
        'thread/resume':{thread},
        'thread/turns/list':{data:[]},
        'host/thread/fork':{thread:{...thread,id:'fork'}},
        'host/skills':{skills:[{name:'test-skill',description:'Local skill'}]},
        'thread/backgroundTerminals/list':{data:[{processId:'session',command:'example process'}]},
        'host/mcp/status':{servers:[{name:'demo',status:'connected',tools:['testTool']}]},
        'model/list':{data:[
          {model:'gpt-example',displayName:'Example',isDefault:true,serviceTiers:[{id:'priority',name:'Fast'}]},
          {model:'other',displayName:'Other',serviceTiers:[{id:'ultrafast',name:'Ultrafast'}]},
        ]},
        'turn/start':{turn:{id:'test'}},
      };
      if(['thread/start','turn/start','thread/queue/add','turn/steer','turn/interrupt','thread/name/set','thread/compact/start','host/thread/fork'].includes(method))actions.push({method,params});
      const reply=JSON.stringify({id,type:'rpc/result',result:results[method]||{data:[]}});
      if(holdUsage&&method==='account/rateLimits/read'){
        holdUsage=false;
        releaseUsage=()=>ws.send(reply);
      }else ws.send(reply);
    });
    ws.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL||'http://127.0.0.1:8899');
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.connected);
  const prompt=page.locator('#prompt');
  const choose=id=>page.locator('[data-autocomplete-id="'+id+'"]').tap();
  const open=()=>page.evaluate(()=>window.__codexWebuiDebug.openThread('old'));
  await open();
  assert.match(await page.locator('#contextUsage').getAttribute('aria-label'),/40%/);
  const fast=page.locator('#fastButton');
  const waitFast=enabled=>page.waitForSelector('#fastButton:enabled[aria-pressed="'+enabled+'"]');
  await waitFast(false);
  await page.waitForSelector('#sidebarUsage:not([hidden])',{state:'attached'});
  const weekly=page.locator('#composerWeekly');
  const details=page.locator('#weeklyDetails');
  const percentage=()=>weekly.evaluate(el=>el.style.getPropertyValue('--weekly-percent'));
  assert.equal(await weekly.innerText(),'70%');
  assert.equal(await details.isVisible(),false);
  limits={
    primary:{windowDurationMins:10080,usedPercent:18,resetsAt:Date.UTC(2026,11,31,17,2)/1000},
    secondary:{windowDurationMins:300,usedPercent:40,resetsAt:Date.UTC(2026,11,25,3,5)/1000},
  };
  await prompt.fill('/status');
  await choose('status');
  await page.waitForFunction(()=>document.querySelector('#statusLimits')?.textContent.includes('2027-01-01 01:02'));
  assert.match(await page.locator('#statusLimits').innerText(),/60%.*\n.*2026-12-25 11:05\s+.*82%.*\n.*2027-01-01 01:02/);
  await page.tap('#commandClose');
  assert.equal(await weekly.innerText(),'82%');
  await weekly.tap();
  await details.waitFor();
  assert.match(await details.innerText(),/82%.*\n.*2027-01-01 01:02/);
  assert.equal(await percentage(),'82');
  const pushReset=seconds=>page.evaluate(seconds=>{
    window.__codexWebuiDebug.notify('account/rateLimits/updated',{rateLimits:{limitId:'codex',
      primary:{windowDurationMins:10080,usedPercent:18,resetsAt:Date.now()/1000+seconds}}});
  },seconds);
  await pushReset(86400+7200+210);
  assert.match(await details.innerText(),/1 ?(天|d) 2 ?(小时|h) 3 ?(分钟|m)/);
  limits={primary:{windowDurationMins:10080,usedPercent:0,resetsAt:Date.now()/1000+604800}};
  await pushReset(2);
  await page.waitForFunction(()=>/1 ?(秒|s)$/.test(document.querySelector('#weeklyDetails').textContent));
  await page.waitForFunction(()=>document.querySelector('#weeklyDetails').textContent.includes('100%'));
  assert.equal(await percentage(),'100');
  await weekly.tap();
  await details.waitFor({state:'hidden'});
  limits={secondary:{windowDurationMins:10080,usedPercent:57,resetsAt:null}};
  await prompt.fill('/status');
  await choose('status');
  await page.waitForFunction(()=>document.querySelector('#statusLimits')?.textContent.includes('43%'));
  assert.doesNotMatch(await page.locator('#statusLimits').innerText(),/1970|2027|2026|Resets|重置/);
  await page.tap('#commandClose');
  assert.match(await weekly.innerText(),/43%/);
  assert.doesNotMatch(await details.textContent(),/2027|Resets|重置/);
  holdUsage=true;
  await prompt.fill('/status');
  await choose('status');
  await page.waitForSelector('#commandDialog[open]');
  assert.ok(releaseUsage);
  const notifyUsage=(limitId,usedPercent)=>page.evaluate(({limitId,usedPercent})=>{
    window.__codexWebuiDebug.notify('account/rateLimits/updated',{rateLimits:{
      limitId,secondary:{windowDurationMins:10080,usedPercent}
    }});
    return document.querySelector('#composerWeekly .weekly-label').textContent;
  },{limitId,usedPercent});
  assert.match(await notifyUsage('other',10),/43%/);
  assert.match(await notifyUsage('codex',92),/8%/);
  releaseUsage();
  await page.tap('#commandClose');
  assert.match(await weekly.innerText(),/8%/);
  assert.equal(await percentage(),'8');
  assert.match(await notifyUsage('codex',100),/\b0%/);
  assert.equal(await percentage(),'0');
  // Docker can supply a weekly window even when account/read has no identity.
  accountType='unknown';
  limits={primary:{windowDurationMins:10080,usedPercent:95}};
  await page.evaluate(()=>window.__codexWebuiDebug.notify('account/updated',{}));
  await page.waitForFunction(()=>document.querySelector('#composerWeekly .weekly-label').textContent==='5%');
  assert.equal(await weekly.isVisible(),true);
  assert.match(await notifyUsage('codex',96),/4%/);
  limits={primary:{windowDurationMins:300,usedPercent:13}};
  await page.evaluate(()=>window.__codexWebuiDebug.notify('account/rateLimits/updated',{rateLimits:{limitId:'codex'}}));
  await weekly.waitFor({state:'hidden'});
  accountType='chatgpt';
  await prompt.fill('draft');
  await fast.tap();
  await waitFast(true);
  assert.equal(await prompt.inputValue(),'draft');
  await prompt.fill('');
  await page.reload();
  await waitFast(true);
  await open();
  for(const model of ['other','gpt-example']){
    await page.tap('#modelButton');
    await page.tap('#modelSubmenuButton');
    await page.tap('.model-option[data-model="'+model+'"]');
    await page.waitForSelector(model==='other'?'#fastButton:disabled[aria-pressed=false]':'#fastButton:enabled[aria-pressed=true]');
  }
  await prompt.fill('/fast');
  await choose('fast');
  await waitFast(false);
  assert.deepEqual(actions,[]);
  for(const value of ['/','／','/new','／new','/new ']){
    await prompt.fill(value);
    await page.waitForSelector('[data-autocomplete-id="new"]');
    const menu=await page.locator('#composerAutocomplete').boundingBox();
    assert.ok(menu.y>=46 && menu.y+menu.height<=(await page.locator('#composer').boundingBox()).y);
    assert.match(await page.locator('.autocomplete-title').first().innerText(),/\/new/);
  }
  await page.evaluate(()=>window.__codexWebuiDebug.notify('turn/started',{threadId:'old',turn:{id:'busy'}}));
  await page.tap('#sendButton');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active===null);
  assert.equal(await prompt.inputValue(),'');
  await open();
  assert.equal(await prompt.inputValue(),'');
  await prompt.fill('/ne');
  await choose('new');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active===null);
  await open();
  await prompt.fill('／new');
  await prompt.press('Enter');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active===null);
  assert.deepEqual(actions,[]);
  await open();
  await prompt.fill('/sub');
  await choose('subagents');
  await page.waitForSelector('#commandDialog[open]');
  assert.match(await page.locator('#commandOutput').innerText(),/No subagents|没有子代理/);
  await page.tap('#commandClose');
  agents=[agent];
  await page.evaluate(()=>window.__codexWebuiDebug.notify('turn/started',{threadId:'old',turn:{id:'busy2'}}));
  await prompt.fill('/subagent');
  await page.tap('#sendButton');
  await page.waitForSelector('#commandDialog[open]');
  assert.equal(await page.locator('#commandOutput [aria-current]').getAttribute('data-thread-id'),'old');
  const worker=page.locator('#commandOutput [data-thread-id="worker"]');
  assert.match(await worker.innerText(),/Worker/);
  await worker.tap();
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active?.id==='worker');
  assert.equal(await prompt.inputValue(),'');
  await prompt.fill('/subagents');
  await choose('subagents');
  await page.tap('#commandOutput [data-thread-id="old"]');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active?.id==='old' && !document.querySelector('#conversation[aria-busy="true"]'));
  assert.equal(await prompt.inputValue(),'');
  assert.deepEqual(actions,[]);
  await prompt.fill('/model');
  await choose('model');
  await page.waitForSelector('#modelMenu:not([hidden])');
  await page.keyboard.press('Escape');
  await prompt.fill('/permissions');
  await page.tap('#sendButton');
  await page.waitForSelector('#permissionMenu:not([hidden])');
  await page.keyboard.press('Escape');
  await prompt.fill('/mention');
  await choose('mention');
  await page.waitForFunction(()=>document.querySelector('#prompt').value==='@');
  await prompt.fill('/mcp');
  await choose('mcp');
  await page.waitForSelector('#commandDialog[open]');
  assert.match(await page.locator('#commandOutput').innerText(),/testTool/);
  await page.tap('#commandClose');
  await prompt.fill('/ps');
  await choose('ps');
  await page.waitForSelector('#commandDialog[open]');
  assert.match(await page.locator('#commandOutput').innerText(),/example process/);
  await page.tap('#commandClose');
  await prompt.fill('/skills');
  await choose('skills');
  await page.tap('#commandOutput button');
  await page.waitForFunction(()=>document.querySelector('#prompt').value==='$test-skill ');
  await prompt.fill('/rename');
  await choose('rename');
  await page.fill('#commandName','Renamed');
  await page.tap('#commandSave');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active?.name==='Renamed');
  await prompt.fill('/compact');
  await choose('compact');
  await prompt.fill('/fork');
  await choose('fork');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active?.id==='fork');
  await prompt.fill('/plan');
  await page.tap('#sendButton');
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.planMode);
  await prompt.fill('make a plan');
  await page.tap('#sendButton');
  await page.waitForSelector('#conversation .user-message');
  assert.deepEqual(actions.map(call=>call.method),['thread/name/set','thread/compact/start','host/thread/fork','turn/start']);
  assert.equal(actions.at(-1).params.collaborationMode.mode,'plan');
  assert.equal(actions.at(-1).params.serviceTier,null);
  await page.evaluate(()=>window.__codexWebuiDebug.notify('turn/started',{threadId:'fork',turn:{id:'test'}}));
  await prompt.fill('/fast');
  await page.tap('#sendButton');
  await waitFast(true);
  await prompt.fill('queue with fast');
  await page.tap('#sendButton');
  await page.waitForFunction(()=>document.querySelector('#prompt').value==='');
  assert.equal(actions.at(-1).method,'thread/queue/add');
  assert.equal(actions.at(-1).params.serviceTier,'priority');
  assert.equal(actions.filter(x=>x.method==='thread/queue/add').length,1);
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),'mobile slash commands, new chat during active turn and plan submission');
}finally{await browser.close()}
