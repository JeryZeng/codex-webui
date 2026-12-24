import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium,webkit} from 'playwright';
import {launchOptions,root} from './browser-runtime.mjs';

const engine=process.env.BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(launchOptions());
try {
  const page=await browser.newPage({viewport:{width:382,height:287},deviceScaleFactor:3,isMobile:true,hasTouch:true});
  page.setDefaultTimeout(5000);
  const errors=[],actions=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.codexMobileAdaptive=true});
  const bridge=join(root,'ios/App/Bridge.js');
  if(existsSync(bridge))await page.addInitScript({path:bridge});
  const thread={id:'old',name:'Previous',cwd:'/example',status:{type:'idle'},canAcceptDirectInput:true};
  await page.routeWebSocket('**/ws',ws=>{
    ws.onMessage(raw=>{
      const {id,method,params}=JSON.parse(raw);
      const results={
        'thread/list':{data:[thread]},
        'thread/read':{thread:{...thread,id:params?.threadId}},
        'thread/resume':{thread},
        'thread/turns/list':{data:[]},
        'host/thread/fork':{thread:{...thread,id:'fork'}},
        'host/skills':{skills:[{name:'test-skill',description:'Local skill'}]},
        'thread/backgroundTerminals/list':{data:[{processId:'session',command:'example process'}]},
        'host/mcp/status':{servers:[{name:'demo',status:'connected',tools:['testTool']}]},
        'model/list':{data:[{model:'gpt-example',displayName:'Example',isDefault:true}]},
        'turn/start':{turn:{id:'test'}},
      };
      if(['thread/start','turn/start','thread/queue/add','turn/steer','turn/interrupt','thread/name/set','thread/compact/start','host/thread/fork'].includes(method))actions.push({method,params});
      ws.send(JSON.stringify({id,type:'rpc/result',result:results[method]||{data:[]}}));
    });
    ws.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL||'http://127.0.0.1:8899');
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.connected);
  const prompt=page.locator('#prompt');
  const choose=id=>page.locator('[data-autocomplete-id="'+id+'"]').tap();
  const open=()=>page.evaluate(()=>window.__codexWebuiDebug.openThread('old'));
  await open();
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
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),'mobile slash commands, new chat during active turn and plan submission');
}finally{await browser.close()}
