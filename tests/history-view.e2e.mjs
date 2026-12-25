import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const engine=process.env.BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(launchOptions());
const base=process.env.CODEX_WEBUI_TEST_URL||'http://127.0.0.1:8899';
try {
  const page=await browser.newPage({viewport:{width:390,height:820},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(7500);
  const errors=[],calls=[];
  page.on('pageerror',err=>errors.push(err.message));
  const threads=['chat','other','running'].map(id=>({id,name:id,cwd:'/example',status:{type:'notLoaded'}}));
  const user=id=>({id,type:'userMessage',content:[{type:'text',text:id}]});
  const answer={id:'answer',type:'agentMessage',text:'Final answer',phase:'final_answer'};
  const log={type:'commandExecution',id:'command',command:'echo hello',status:'completed',aggregatedOutput:'command output'};
  const work={type:'agentMessage',id:'comment',phase:'commentary',text:'Work in progress'};
  const replyText='<send_user_message_question_reply>[{"questionItemId":"q","question":"Which mode?","answer":"Voice"}]</send_user_message_question_reply>';
  const followup={...user('follow-up'),content:[{type:'text',text:replyText}]};
  const compact={id:'t1',status:'completed',durationMs:8200,items:[user('ask'),followup,answer],
    process:{cursor:null,automations:[],sideTasks:[],files:false}};
  const turn={id:'t1',status:'completed',items:[user('ask'),work,log,followup,answer]};
  const active={id:'t2',status:'inProgress',items:[user('active'),{...log,id:'running-cmd',aggregatedOutput:undefined,deferredOutput:{cursor:null}},
    {...work,id:'note',text:'Working'}]};
  let release,detailAttempts=0,hold=false,finished=false;
  await page.routeWebSocket('**/ws',ws=>{
    ws.onMessage(raw=>{
      const {id,method,params}=JSON.parse(raw);
      const reply=result=>ws.send(JSON.stringify({type:'rpc/result',id,result}));
      if(method==='thread/list')return reply({data:threads});
      if(method==='thread/read')return reply({thread:threads.find(t=>t.id===params.threadId)});
      if(method!=='host/thread/history')return reply({data:[]});
      calls.push(params);
      if(params.op==='detail'){
        if(params.turnId==='t2')return reply({turn:{id:'t2',status:'completed',items:[
          ...active.items,{...work,id:'missed',text:'Last step'},answer]}});
        if(++detailAttempts===1)return ws.send(JSON.stringify({type:'rpc/error',id,error:'transient error'}));
        return reply({turn});
      }
      if(params.op==='output')return reply({item:{...log,id:'running-cmd'}});
      if(params.op==='sync'){
        if(finished && params.revision==='two')
          return reply({data:[{...compact,id:'t2',items:[user('active'),answer]}],stamp:'finished'});
        if(params.revision==='one')return reply({base:'one',revision:'two',header:{id:'t2',status:'inProgress'},length:3,
          changes:[{index:2,item:{...work,id:'note',text:' now'},append:'text'}]});
        return reply({unchanged:true,revision:params.revision,stamp:params.stamp});
      }
      if(params.threadId==='running')return reply({data:[active],revision:'one'});
      if(params.threadId==='other')return reply({data:[],stamp:'other'});
      if(hold){release=()=>reply({unchanged:true,stamp:params.stamp});return}
      if(params.stamp==='saved')return reply({unchanged:true,stamp:params.stamp});
      reply({data:[compact],stamp:'saved'});
    });
    ws.send(JSON.stringify({type:'bridge/status',historyView:true,status:'connected'}));
  });
  await page.goto(base);
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.threads.length);
  assert.equal(calls.length,0);
  const open=id=>page.evaluate(id=>window.__codexWebuiDebug.openThread(id),id);
  assert(await open('chat'));
  const root=page.locator('#conversation'),button=root.locator('[data-worked-for-divider]');
  await button.waitFor();
  assert.equal(await root.locator('.user-message').count(),2);
  assert.equal(await root.locator('.activity-item').count(),0);
  assert.equal(await root.locator('.turn-final-slot .message-text').count(),1);
  assert.equal(detailAttempts,0);
  await button.click();
  await page.waitForFunction(()=>!document.querySelector('[data-worked-for-divider]').hasAttribute('aria-busy'));
  assert.equal(await button.getAttribute('aria-expanded'),'false');
  await button.click();
  await root.locator('.assistant-commentary').waitFor();
  assert.equal(await root.locator('.user-message').count(),2);
  await button.click();
  await button.click();
  assert.equal(detailAttempts,2);
  assert(await open('other'));
  hold=true;
  const opening=open('chat');
  await root.locator('.history-preview').waitFor({state:'attached'});
  assert.equal(await root.locator('.history-preview .question-reply strong').textContent(),'Voice');
  assert((await root.textContent()).includes('Final answer'));
  const cachedWidth=await root.locator('.history-preview .message-text').evaluate(el=>el.clientWidth);
  assert(cachedWidth>250,'preview must use the full message column');
  assert.equal(calls.at(-1).stamp,'saved');
  release();
  assert(await opening);
  assert.equal(await root.locator('.history-preview').count(),0);
  assert.equal(await root.locator('.question-reply strong').textContent(),'Voice');
  assert.equal(await root.locator('.turn-final-slot .message-text').count(),1);
  assert.equal(await root.locator('.turn-final-slot .message-text').evaluate(el=>el.clientWidth),cachedWidth);
  hold=false;
  assert(await open('other'));
  await page.evaluate(()=>{
    const replace=Element.prototype.replaceChildren;
    Element.prototype.replaceChildren=function(...args){
      if(args[0]?.classList?.contains('history-preview')){
        Element.prototype.replaceChildren=replace;
        throw Error('Preview unavailable');
      }
      return replace.apply(this,args);
    };
  });
  const prior=calls.length;
  assert(await open('chat'));
  assert.deepEqual(calls.slice(prior).filter(x=>x.op==='page').map(x=>x.stamp),['saved',undefined]);
  assert.equal(await root.locator('.question-reply strong').textContent(),'Voice');
  assert.notEqual(await root.getAttribute('aria-busy'),'true');
  assert(await open('running'));
  await root.getByText('Working now',{exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.op==='output').length,0);
  await root.locator('[data-item-id="running-cmd"]').click();
  await root.locator('.command-shell-output pre').filter({hasText:'command output'}).waitFor();
  assert.equal(calls.filter(c=>c.op==='output').length,1);
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active.turns[0].items[2].text==='Working now');
  finished=true;
  await button.click();
  await root.getByText('Last step',{exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.op==='detail'&&c.turnId==='t2').length,1);
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),'summary, lazy details, retry, cache, live patch and command output');
} finally {await browser.close()}
