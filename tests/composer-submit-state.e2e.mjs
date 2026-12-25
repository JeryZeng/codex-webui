import { createServer } from 'node:net';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { launchOptions } from './browser-runtime.mjs';
const root=new URL('..',import.meta.url).pathname;
async function freePort(){return await new Promise((resolve,reject)=>{const probe=createServer();probe.once('error',reject);probe.listen(0,'127.0.0.1',()=>{const address=probe.address();if(!address||typeof address==='string')return reject(new Error('Could not allocate composer test port'));probe.close(error=>error?reject(error):resolve(address.port))})})}
async function waitFor(check,timeout=20_000){const started=Date.now();while(Date.now()-started<timeout){try{if(await check())return}catch{}await Bun.sleep(50)}throw new Error('Timed out waiting for composer test server')}
const port=await freePort(),base=`http://127.0.0.1:${port}`;
const server=Bun.spawn(['bun','--no-env-file','run','server.ts'],{cwd:root,env:{...process.env,HOST:'127.0.0.1',PORT:String(port)},stdout:'ignore',stderr:'ignore'});
let browser;
try{
  await waitFor(async()=>(await fetch(`${base}/api/health`)).ok);
  browser=await chromium.launch(launchOptions());
  const context=await browser.newContext({viewport:{width:1018,height:760},colorScheme:'dark'});
  await context.addInitScript(()=>{if(window===window.top)localStorage.setItem('codex-webui-locale','en')});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base,{waitUntil:'networkidle'});
  await page.waitForFunction(()=>globalThis.__codexWebuiDebug?.syncTurnSnapshot);
  await page.evaluate(()=>{
    const api=globalThis.__codexWebuiDebug;
    api.state.active={id:'composer-thread',name:'Composer thread',cwd:api.state.config.defaultCwd,turns:[]};
    api.syncTurnSnapshot({id:'composer-turn',status:'inProgress',itemsView:'full',items:[]});
    api.notify('turn/started',{threadId:'other-thread',turn:{id:'other-turn'}});
    window.__composerRpcCalls=[];
    window.__composerOriginalFetch=window.fetch;
    window.__composerOriginalTransport=api.state.transport;
    api.state.transport='sse';
    window.fetch=async(resource,options={})=>{
      const url=new URL(typeof resource==='string'?resource:resource.url,location.href);
      if(url.pathname==='/api/files/upload'&&window.__composerUploadHold){
        window.__composerUploadStarted=(window.__composerUploadStarted||0)+1;
        return await new Promise((resolve,reject)=>{
          window.__composerResolveUpload=()=>resolve(new Response(JSON.stringify({path:'/tmp/codex-webui-upload/notes.txt'}),{status:200,headers:{'content-type':'application/json'}}));
          options.signal?.addEventListener('abort',()=>reject(new DOMException('The user aborted a request.','AbortError')),{once:true});
        });
      }
      if(url.pathname==='/api/rpc'){
        const payload=JSON.parse(options.body||'{}');
        window.__composerRpcCalls.push(payload);
        if(window.__composerConflictMode&&payload.method==='thread/resume')return new Response(JSON.stringify({type:'rpc/error',id:payload.id,error:'thread external-thread already has an active writer',code:'thread_active_writer'}),{status:200,headers:{'content-type':'application/json'}});
        const ok = result => Response.json({type:'rpc/result',id:payload.id,result});
        const list = (window.__queue ??= []);
        if (payload.method === 'turn/steer' && window.__rejectSteer) {
          return Response.json({type:'rpc/error',id:payload.id,error:'Steer failed'});
        }
        if (payload.method === 'thread/queue/list') return ok({data:list.filter(item=>item.threadId===payload.params.threadId)});
        if (payload.method === 'thread/queue/add') {
          if (window.__holdQueue) {
            return new Promise(resolve => window.__rejectQueue = () => resolve(Response.json({type:'rpc/error',id:payload.id,error:'Queue failed'})));
          }
          list.push({...payload.params,id:String(payload.id)});
          return ok({queuedSubmission:list.at(-1)});
        }
        if (payload.method === 'host/queue/recall') {
          const item = list.find(item=>item.id===payload.params.queuedSubmissionId);
          window.__queue = list.filter(entry=>entry!==item);
          if (!item) return Response.json({type:'rpc/error',id:payload.id,error:'This message has already left the queue.'});
          return ok({input:item.input});
        }
        if (payload.method === 'host/queue/steer') {
          const queued = list.find(item=>item.id===payload.params.queuedSubmissionId);
          if (window.__rejectSteer) return Response.json({type:'rpc/error',id:payload.id,error:'Could not steer. The message was queued again.'});
          window.__queue = list.filter(item=>item!==queued);
          window.__deliverSteer = () => api.notify('item/completed',{
            threadId:queued.threadId, turnId:payload.params.expectedTurnId,
            item:{id:'real-'+queued.id, clientId:queued.clientUserMessageId, type:'userMessage',content:queued.input}
          });
          if (window.__holdSteer) return new Promise(resolve=>window.__acceptSteer=()=>resolve(ok({})));
          return ok({});
        }
        if (window.__composerStaleMode) {
          if(payload.method==='turn/interrupt')return new Response(JSON.stringify({type:'rpc/error',id:payload.id,error:'No active turn to interrupt',code:'no_active_turn'}),{status:200,headers:{'content-type':'application/json'}});
          if(payload.method==='host/thread/live')return new Response(JSON.stringify({type:'rpc/result',result:{active:false,turn:null}}),{status:200,headers:{'content-type':'application/json'}});
          if(payload.method==='thread/turns/list')return ok({data:[{id:window.__composerStaleTurnId,status:'completed',itemsView:'full',items:[]}]});
        }
        return new Response(JSON.stringify({type:'rpc/result',result:{turnId:payload.params?.expectedTurnId||payload.params?.turnId||'ok'}}),{status:200,headers:{'content-type':'application/json'}});
      }
      return window.__composerOriginalFetch(resource,options);
    };
  });
  const stop=await page.evaluate(()=>({mode:document.querySelector('#sendButton')?.dataset.submitMode,title:document.querySelector('#sendButton')?.title,turnId:document.querySelector('#sendButton')?.dataset.turnId,stopped:document.querySelector('#sendButton')?.classList.contains('stop'),square:Boolean(document.querySelector('#sendButton rect[fill="currentColor"]'))}));
  await page.locator('#prompt').fill('Change direction while this task is running.');
  const steer=await page.evaluate(()=>({mode:document.querySelector('#sendButton')?.dataset.submitMode,title:document.querySelector('#sendButton')?.title,stopped:document.querySelector('#sendButton')?.classList.contains('stop'),arrow:Boolean(document.querySelector('#sendButton path[d="M12 19V5"]'))}));
  const composing = await page.evaluate(()=>{
    const prompt = document.querySelector('#prompt');
    const callsBefore = window.__composerRpcCalls.length;
    const value = prompt.value;
    const events = [{isComposing:true}, {keyCode:229}, {ctrlKey:true,isComposing:true}].map(options=>{
      const event = new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true, ...options});
      prompt.dispatchEvent(event);
      return event.defaultPrevented;
    });
    return {events, valuePreserved: prompt.value===value, submitted:window.__composerRpcCalls.length!==callsBefore};
  });
  if(composing.events.some(Boolean)||!composing.valuePreserved||composing.submitted){
    throw new Error('IME confirmation was intercepted: '+JSON.stringify(composing));
  }
  await page.locator('#prompt').press('Shift+Enter');
  if(!(await page.locator('#prompt').inputValue()).includes('\n'))throw new Error('Shift+Enter should insert a newline');
  await page.locator('#prompt').fill('Change direction while this task is running.');
  await page.locator('#prompt').press('Enter');
  await page.waitForTimeout(100);
  const afterSteer=await page.evaluate(()=>({input:document.querySelector('#prompt')?.value,mode:document.querySelector('#sendButton')?.dataset.submitMode,call:window.__composerRpcCalls.find(call=>call.method==='thread/queue/add')}));
  assert.ok(afterSteer.call.params.clientUserMessageId);
  const queued = page.locator('#messageQueue');
  const steerNow = queued.getByRole('button',{name:'Steer now'});
  const edit = queued.getByRole('button',{name:'Edit queued message'});
  for (const action of [edit,steerNow]) {
    assert.equal(await action.innerText(), '');
    assert.equal(await action.locator('svg').count(), 1);
    assert.ok((await action.boundingBox()).width >= 40);
  }
  await page.fill('#prompt', 'Second'.repeat(80));
  await page.press('#prompt','Enter');
  await steerNow.nth(1).waitFor();
  const queueBox = await page.locator('#messageQueue').boundingBox();
  const composerBox = await page.locator('#composer').boundingBox();
  assert.ok(queueBox.y + queueBox.height < composerBox.y);
  assert.equal(queueBox.x, composerBox.x);
  assert.equal(queueBox.width, composerBox.width);
  assert.ok(await page.locator('#messageQueue').evaluate(el=>el.scrollWidth===el.clientWidth));
  await page.evaluate(()=>{
    window.__holdSteer=true;
    window.__codexWebuiDebug.notify('item/started',{turnId:'composer-turn',item:{id:'tool',type:'commandExecution',command:'bun test'}});
  });
  await steerNow.nth(1).click();
  const preview=page.locator('.user-turn[data-pending-steer]');
  assert.equal(await preview.locator('.user-message').textContent(),'Second'.repeat(80));
  assert.match(await preview.locator('.steer-status').textContent(),/after the current tool call/);
  await page.evaluate(()=>{
    window.__holdSteer=false;
    window.__acceptSteer();
    window.__codexWebuiDebug.notify('item/completed',{turnId:'composer-turn',item:{id:'tool',type:'commandExecution',command:'bun test'}});
  });
  assert.equal(await preview.locator('.steer-status').textContent(),'Waiting to steer…');
  await page.evaluate(()=>{window.__deliverSteer();window.__deliverSteer()});
  assert.equal(await preview.count(),0);
  assert.equal(await page.locator('.user-message').filter({hasText:'Second'}).count(),1);
  await page.waitForFunction(()=>document.querySelectorAll('#messageQueue>div').length===1);
  assert.match(await page.locator('#messageQueue').innerText(), /Change direction/);
  const immediate = await page.evaluate(()=>window.__composerRpcCalls.filter(call=>call.method==='host/queue/steer'));
  assert.equal(immediate.length, 1);
  assert.equal(immediate[0].params.expectedTurnId,'composer-turn');
  assert.notEqual(immediate[0].params.queuedSubmissionId,String(afterSteer.call.id));
  await page.fill('#prompt','Direct update');
  await page.press('#prompt','Control+Enter');
  await page.waitForFunction(()=>window.__composerRpcCalls.some(c=>c.method==='turn/steer'));
  const direct = await page.evaluate(()=>window.__composerRpcCalls.find(c=>c.method==='turn/steer').params);
  assert.equal(direct.threadId,'composer-thread');
  assert.equal(direct.expectedTurnId,'composer-turn');
  assert.ok(direct.clientUserMessageId);
  assert.deepEqual(direct.input,[{type:'text',text:'Direct update'}]);
  assert.equal(await page.inputValue('#prompt'),'');
  assert.equal(await preview.locator('.user-message').textContent(),'Direct update');
  await page.evaluate(params=>window.__codexWebuiDebug.notify('item/completed',{
    threadId:params.threadId,turnId:params.expectedTurnId,
    item:{id:'direct',clientId:params.clientUserMessageId,type:'userMessage',content:params.input}
  }),direct);
  assert.equal(await preview.count(),0);
  assert.equal(await page.locator('.user-message').filter({hasText:'Direct update'}).count(),1);
  await page.press('#prompt','Control+Enter');
  assert.equal(await page.evaluate(()=>window.__composerRpcCalls.some(c=>c.method==='turn/interrupt')),false);
  await page.evaluate(()=>{window.__rejectSteer=true});
  await page.fill('#prompt','Retry this update');
  await page.press('#prompt','Control+Enter');
  await page.waitForFunction(()=>document.querySelector('#toast').textContent==='Steer failed');
  await page.evaluate(()=>{window.__rejectSteer=false});
  assert.equal(await page.inputValue('#prompt'),'Retry this update');
  assert.equal(await preview.count(),0);
  assert.equal(await page.evaluate(()=>window.__composerRpcCalls.filter(c=>c.method==='thread/queue/add').length),2);
  assert.equal(await queued.innerText(),'Change direction while this task is running.');
  await page.fill('#prompt','Keep this draft');
  await edit.click();
  await page.waitForFunction(()=>document.querySelector('#messageQueue').hidden);
  assert.equal(await page.inputValue('#prompt'),'Keep this draft\n\nChange direction while this task is running.');
  assert.ok(await page.locator('#prompt').evaluate(e=>document.activeElement===e && e.selectionStart===e.value.length));
  assert.equal(await page.evaluate(()=>window.__composerRpcCalls.filter(c=>c.method==='host/queue/steer').length),1);
  await page.fill('#prompt','Edited text');
  await page.press('#prompt','Enter');
  await steerNow.waitFor();
  assert.equal(await queued.innerText(),'Edited text');
  await page.evaluate(()=>{window.__rejectSteer=true});
  await steerNow.click();
  await steerNow.waitFor();
  assert.equal(await preview.count(),0);
  assert.equal(await queued.innerText(),'Edited text');
  await page.evaluate(()=>{window.__rejectSteer=false;window.__holdSteer=true;window.__acceptSteer=null});
  await steerNow.click();
  await page.waitForFunction(()=>!!window.__acceptSteer);
  await page.evaluate(()=>{window.__deliverSteer();window.__holdSteer=false;window.__acceptSteer()});
  assert.equal(await preview.count(),0);
  assert.equal(await page.locator('.user-message').filter({hasText:'Edited text'}).count(),1);
  await page.waitForFunction(()=>document.querySelector('#messageQueue').hidden);
  assert.equal(await page.locator('#messageQueue').boundingBox(), null);
  await page.click('#sendButton');
  await page.waitForTimeout(100);
  const interrupt=await page.evaluate(()=>({mode:document.querySelector('#sendButton')?.dataset.submitMode,call:window.__composerRpcCalls.find(call=>call.method==='turn/interrupt')}));
  const send=await page.evaluate(()=>{const api=globalThis.__codexWebuiDebug;api.syncTurnSnapshot({id:'composer-turn',status:'completed',itemsView:'full',items:[]});const button=document.querySelector('#sendButton');return{mode:button?.dataset.submitMode,title:button?.title,stopped:button?.classList.contains('stop'),arrow:Boolean(button?.querySelector('path[d="M12 19V5"]'))}});
  await page.evaluate(()=>{const api=globalThis.__codexWebuiDebug;api.state.active={id:'external-thread',name:'External thread',cwd:api.state.config.defaultCwd,turns:[],canAcceptDirectInput:null};api.syncTurnSnapshot({id:'external-turn',status:'inProgress',itemsView:'full',items:[]});window.__composerConflictMode=true;window.__composerConflictCallStart=window.__composerRpcCalls.length});
  await page.locator('#prompt').fill('Keep this message when the CLI owns the task.');
  await page.click('#sendButton');
  await page.waitForFunction(()=>document.querySelector('#toast')?.textContent.includes('another Codex'));
  const conflict=await page.evaluate(()=>({input:document.querySelector('#prompt')?.value,toast:document.querySelector('#toast')?.textContent?.trim(),activeId:globalThis.__codexWebuiDebug.state.active?.id,calls:window.__composerRpcCalls.slice(window.__composerConflictCallStart).map(call=>call.method).filter(method=>method!=='thread/list'),mode:document.querySelector('#sendButton')?.dataset.submitMode}));
  await page.evaluate(()=>{const api=globalThis.__codexWebuiDebug;window.__composerConflictMode=false;api.state.active={id:'stale-thread',name:'Stale thread',cwd:api.state.config.defaultCwd,turns:[],canAcceptDirectInput:true};api.syncTurnSnapshot({id:'stale-turn',status:'inProgress',itemsView:'full',items:[]});window.__composerStaleMode=true;window.__composerStaleTurnId='stale-turn';window.__composerStaleSteerAttempted=false;window.__composerStaleCallStart=window.__composerRpcCalls.length;document.querySelector('#toast')?.classList.remove('show')});
  await page.locator('#prompt').fill('Continue after the previous turn already finished.');
  await page.locator('#prompt').press('Enter');
  await page.waitForFunction(()=>window.__composerRpcCalls.slice(window.__composerStaleCallStart).some(call=>call.method==='thread/queue/add'));
  await page.waitForTimeout(100);
  const staleSteer = await page.evaluate(()=>window.__composerRpcCalls.slice(window.__composerStaleCallStart).map(call=>call.method));
  assert.equal(staleSteer.filter(method=>method==='thread/queue/add').length, 1);
  assert.ok(!staleSteer.some(method=>method==='turn/start'||method==='turn/steer'));
  await page.evaluate(()=>{const api=globalThis.__codexWebuiDebug;api.state.active={id:'stale-stop-thread',name:'Stale stop thread',cwd:api.state.config.defaultCwd,turns:[],canAcceptDirectInput:true};api.syncTurnSnapshot({id:'stale-stop-turn',status:'inProgress',itemsView:'full',items:[]});window.__composerStaleTurnId='stale-stop-turn';window.__composerStaleSteerAttempted=true;window.__composerStaleStopCallStart=window.__composerRpcCalls.length});
  await page.locator('#prompt').fill('');
  await page.click('#sendButton');
  await page.waitForFunction(()=>document.querySelector('#sendButton')?.dataset.submitMode==='send'&&document.querySelector('#sendButton')?.dataset.turnId==='');
  const staleStop=await page.evaluate(()=>{const calls=window.__composerRpcCalls.slice(window.__composerStaleStopCallStart);return{mode:document.querySelector('#sendButton')?.dataset.submitMode,turnId:document.querySelector('#sendButton')?.dataset.turnId,interruptTurnId:calls.find(call=>call.method==='turn/interrupt')?.params?.turnId}});
  await page.evaluate(()=>{const api=globalThis.__codexWebuiDebug;api.state.active={id:'origin-thread',name:'Origin thread',cwd:api.state.config.defaultCwd,turns:[],canAcceptDirectInput:true};api.syncTurnSnapshot({id:'origin-turn',status:'inProgress',itemsView:'full',items:[]});window.__composerStaleMode=true;window.__composerStaleTurnId='origin-turn';window.__composerStaleSteerAttempted=false;window.__holdQueue=true;window.__composerOriginCallStart=window.__composerRpcCalls.length});
  await page.locator('#prompt').fill('This belongs to the origin thread.');
  await page.locator('#prompt').press('Enter');
  await page.waitForFunction(()=>!!window.__rejectQueue);
  await page.evaluate(()=>{const api=globalThis.__codexWebuiDebug;api.state.active={id:'other-thread',name:'Other thread',cwd:api.state.config.defaultCwd,turns:[],canAcceptDirectInput:true};api.state.composerMentions=[];api.syncTurnSnapshot({id:'other-turn',status:'inProgress',itemsView:'full',items:[]});window.__rejectQueue();window.__holdQueue=false});
  await page.waitForTimeout(200);
  const crossThread=await page.evaluate(()=>window.__composerRpcCalls.slice(window.__composerOriginCallStart).filter(call=>call.method==='thread/queue/add').map(call=>call.params.threadId));
  assert.deepEqual(crossThread,['origin-thread']);
  assert.equal(await page.inputValue('#prompt'),'');
  await page.evaluate(()=>{const api=globalThis.__codexWebuiDebug;window.__composerConflictMode=false;api.state.active={id:'upload-thread',name:'Upload thread',cwd:api.state.config.defaultCwd,turns:[],canAcceptDirectInput:true};api.syncTurnSnapshot({id:'upload-turn',status:'inProgress',itemsView:'full',items:[]});window.__composerUploadHold=true;window.__composerUploadStarted=0;window.__composerUploadCallStart=window.__composerRpcCalls.length;document.querySelector('#toast')?.classList.remove('show')});
  await page.evaluate(()=>{window.__composerStaleMode=false});
  await page.setViewportSize({width:390,height:770});
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const chooseImage=()=>page.setInputFiles('#composerFileInput',{name:'shot.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  const photo={type:'image',url:'data:image/png;base64,'+png};
  await page.fill('#prompt','');
  await chooseImage();
  await page.waitForFunction(()=>document.querySelector('#composerImages img')?.naturalWidth);
  assert.equal(await page.inputValue('#prompt'),'');
  assert.equal(await page.getAttribute('#sendButton','data-submit-mode'),'queue');
  assert.equal(await page.evaluate(()=>window.__composerUploadStarted),0);
  assert.equal(await page.evaluate(()=>window.__composerRpcCalls.slice(window.__composerUploadCallStart).some(c=>JSON.stringify(c).includes('data:image'))),false);
  await page.click('#sendButton');
  await page.waitForFunction(()=>document.querySelector('#messageQueue img')?.naturalWidth);
  assert.deepEqual(await page.evaluate(()=>window.__queue.at(-1).input),[photo]);
  assert.equal(await page.locator('#composerImages img').count(),0);
  await edit.click();
  await page.waitForFunction(()=>document.querySelector('#composerImages img')?.naturalWidth);
  assert.equal(await page.inputValue('#prompt'),'');
  await page.fill('#prompt','Photo caption');
  await page.click('#sendButton');
  await edit.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__queue.at(-1).input),[photo,{type:'text',text:'Photo caption'}]);
  await steerNow.click();
  await page.waitForFunction(()=>document.querySelector('#messageQueue').hidden);
  assert.equal(await preview.locator('img').count(),1);
  await page.evaluate(()=>globalThis.__codexWebuiDebug.syncTurnSnapshot({id:'upload-turn',status:'completed',items:[]}));
  assert.equal(await preview.count(),0);
  assert.match(await page.locator('#toast').textContent(),/Steer unconfirmed/);
  await chooseImage();
  await page.fill('#prompt','Describe this');
  await page.press('#prompt','Control+Enter');
  await page.waitForFunction(()=>document.querySelector('.user-images img')?.naturalWidth);
  const photoTime = page.locator('.user-turn:has(.user-message img) .user-message-time');
  assert.match(await photoTime.textContent(), /^\d\d:\d\d$/);
  const content=[photo,{type:'text',text:'Describe this'}];
  assert.deepEqual(await page.evaluate(()=>window.__composerRpcCalls.findLast(call=>call.method==='turn/start').params.input),content);
  await page.evaluate(content=>{
    const api=globalThis.__codexWebuiDebug;
    api.notify('item/completed',{threadId:'upload-thread',turnId:'photo-turn',item:{type:'userMessage',id:'photo-message',content,startedAtMs:Date.UTC(2024,0,2,3,4)}});
    api.syncTurnSnapshot({id:'upload-turn',status:'inProgress',itemsView:'full',items:[]});
  },content);
  assert.equal(await page.locator('.user-images img').count(),1);
  assert.equal(await page.locator('.user-message:has(img)').textContent(),'Describe this');
  assert.equal(await photoTime.getAttribute('datetime'),'2024-01-02T03:04:00.000Z');
  assert.equal(await page.evaluate(()=>window.__composerUploadStarted),0);
  const chooseText=()=>page.setInputFiles('#composerFileInput',{name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('notes')});
  await chooseText();
  await page.waitForFunction(()=>window.__composerUploadStarted===1);
  const uploadStop=await page.evaluate(()=>({mode:document.querySelector('#sendButton')?.dataset.submitMode,sendDisabled:document.querySelector('#sendButton')?.disabled,attachDisabled:document.querySelector('[data-composer-control="add"]')?.disabled}));
  await page.locator('#prompt').fill('Steer after upload.');
  const uploadSteer=await page.evaluate(()=>({mode:document.querySelector('#sendButton')?.dataset.submitMode,sendDisabled:document.querySelector('#sendButton')?.disabled}));
  await page.locator('#prompt').fill('');
  await page.click('#sendButton');
  await page.waitForFunction(()=>window.__composerRpcCalls.slice(window.__composerUploadCallStart).some(call=>call.method==='turn/interrupt'));
  const uploadInterrupt=await page.evaluate(()=>({turnId:window.__composerRpcCalls.slice(window.__composerUploadCallStart).find(call=>call.method==='turn/interrupt')?.params?.turnId}));
  await page.evaluate(()=>{globalThis.__codexWebuiDebug.state.composerMentions=[];window.__composerResolveUpload()});
  await page.waitForFunction(()=>document.querySelector('#prompt')?.value.includes('Attached file:'));
  const uploadDone=await page.evaluate(()=>({prompt:document.querySelector('#prompt')?.value,sendDisabled:document.querySelector('#sendButton')?.disabled,attachDisabled:document.querySelector('[data-composer-control="add"]')?.disabled}));
  await page.locator('#prompt').fill('');
  await chooseText();
  await page.waitForFunction(()=>window.__composerUploadStarted===2);
  await page.evaluate(()=>globalThis.__codexWebuiDebug.startNewTask());
  await page.waitForFunction(()=>document.querySelector('[data-composer-control="add"]')?.disabled===false);
  const uploadAborted=await page.evaluate(()=>({prompt:document.querySelector('#prompt')?.value,mode:document.querySelector('#sendButton')?.dataset.submitMode,sendDisabled:document.querySelector('#sendButton')?.disabled}));
  const result={stop,steer,afterSteer,interrupt,send,conflict,staleSteer,staleStop,crossThread,uploadStop,uploadSteer,uploadInterrupt,uploadDone,uploadAborted,errors};
  console.log(JSON.stringify(result,null,2));
  if(errors.length||stop.mode!=='stop'||stop.title!=='Stop'||stop.turnId!=='composer-turn'||!stop.stopped||!stop.square||steer.mode!=='queue'||steer.title!=='Queue message'||steer.stopped||!steer.arrow||afterSteer.input!==''||afterSteer.mode!=='stop'||afterSteer.call?.params?.threadId!=='composer-thread'||afterSteer.call?.params?.input?.[0]?.text!=='Change direction while this task is running.'||interrupt.mode!=='stop'||interrupt.call?.params?.threadId!=='composer-thread'||interrupt.call?.params?.turnId!=='composer-turn'||send.mode!=='send'||send.title!=='Send message'||send.stopped||!send.arrow||conflict.input!=='Keep this message when the CLI owns the task.'||conflict.toast!=='This task is currently running in another Codex app or CLI. Close it there, then try again.'||conflict.activeId!=='external-thread'||JSON.stringify(conflict.calls)!==JSON.stringify(['thread/resume'])||conflict.mode!=='queue'||staleStop.mode!=='send'||staleStop.turnId!==''||staleStop.interruptTurnId!=='stale-stop-turn'||uploadStop.mode!=='stop'||uploadStop.sendDisabled!==false||uploadStop.attachDisabled!==true||uploadSteer.mode!=='queue'||uploadSteer.sendDisabled!==true||uploadInterrupt.turnId!=='upload-turn'||!uploadDone.prompt?.includes('Attached file: "/tmp/codex-webui-upload/notes.txt"')||uploadDone.sendDisabled!==false||uploadDone.attachDisabled!==false||uploadAborted.prompt!==''||uploadAborted.mode!=='send'||uploadAborted.sendDisabled!==false)process.exitCode=1;
}finally{
  await browser?.close();
  server.kill();
  await server.exited;
}
