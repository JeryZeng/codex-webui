import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { root, launchOptions } from './browser-runtime.mjs';

// Exercise the actual WebUI bridge and both transports without calling Codex or Apple.
const bridge=join(root,'ios/App/Bridge.js');
const withNativeBridge=existsSync(bridge);
const dir=mkdtempSync(join(tmpdir(),'codex-mobile-'));
const fixture=String.raw`#!/usr/bin/env node
const send = m => console.log(JSON.stringify(m));
const thread = {id:"mobile",name:"Mobile",cwd:process.cwd(),status:{type:"active"},turns:[]};
const turn = {id:"turn",status:"inProgress",items:[{id:"msg",type:"agentMessage",text:"Example\n\n~~~js\nconst a = 'hello'; // note\n~~~"}]};
const params = {threadId:"mobile",turnId:"turn",itemId:"tool"};
require("readline").createInterface({input:process.stdin}).on("line",line=>{
 const {id,method,result,params:args}=JSON.parse(line);
 if(method==="turn/steer"){
   const text=args.input[0].text;
   const items=[{type:'userMessage',id:'answer-1',content:[{type:'text',text}]},
     {type:'userMessage',id:'answer-2',content:[{type:'text',text:text+'\n\nextra text'}]}];
   turn.items.push(...items);
   for(const item of items)send({method:'item/completed',params:{...params,item}});
 }
 if(!method){
   require("fs").appendFileSync(process.env.HOME+"/answers",JSON.stringify({id,result})+"\n");
   return;
 }
 if(method==="initialized"){
   send({id:"q",method:"item/tool/requestUserInput",params:{...params,questions:[
     {id:"color",header:"Color",question:"Pick one",isOther:true,options:[{label:"Blue",description:"Sky"}]},
     {id:"detail",header:"Detail",question:"Enter text"},
     {id:"password",header:"Secret",question:"Enter secret",isSecret:true}
   ]}});
   send({id:12,method:"item/commandExecution/requestApproval",params:{...params,itemId:"check",command:"pwd"}});
   return;
 }
 const response={"thread/read":{thread},"thread/list":{data:[thread]},"thread/turns/list":{data:[turn]},"thread/resume":{thread},
   "initialize":{codexHome:process.env.HOME},"account/read":{account:null}};
 if(id!==undefined)send({id,result:response[method]||{data:[]}});
});
`;
writeFileSync(join(dir,'codex'),fixture,{mode:0o700});
const listener=createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port=listener.address().port;
listener.close();
const origin='http://127.0.0.1:'+port;
const child=spawn('bun',['--no-env-file','run','server.ts'],{cwd:root,env:{
  HOME:dir,PORT:String(port),HOST:'127.0.0.1',PATH:dir+':'+process.env.PATH,
},stdio:['ignore','ignore','inherit']});
let browser;
try {
  for(let n=0;n<100;n++){
    const health=await fetch(origin+'/api/health').then(r=>r.json()).catch(()=>null);
    if(health?.codex){assert.equal(health.apns,false);break}
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  const events=await fetch(origin+'/api/events',{signal:AbortSignal.timeout(7000)});
  const reader=events.body.getReader();
  let buffer='',requestKey;
  const decoder=new TextDecoder();
  while(!requestKey){
    const {value,done}=await reader.read();
    assert(!done);
    const lines=(buffer+decoder.decode(value,{stream:true})).split('\n');
    buffer=lines.pop();
    for(const line of lines){
      if(!line.startsWith('data: '))continue;
      const event=JSON.parse(line.slice(6));
      const requests=event.type==='codex/request'?[event.payload]:event.requests;
      requestKey ||= requests?.find(r=>r.id==='q')?.requestKey;
    }
  }
  await reader.cancel();
  assert(requestKey);
  browser=await chromium.launch(launchOptions());
  const errors=[],pages=[];
  for(const sse of [false,true]){
    const page=await browser.newPage({viewport:{width:390,height:800},isMobile:true,hasTouch:true,colorScheme:sse?'dark':'light'});
    page.setDefaultTimeout(7000);
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    // The app retains its SSH-scoped store when the tunnel origin changes.
    const memory = new Map();
    await page.exposeFunction('nativeDraft',({key,value})=>{
      assert.match(key,/^(thread|new):/);
      if (value===undefined) return memory.get(key) || '';
      if (value) memory.set(key,value);
      else memory.delete(key);
      return '';
    });
    await page.addInitScript(sse=>{
      if(sse)window.WebSocket=undefined;
      if(window===window.top)localStorage.clear();
      window.webkit={messageHandlers:{codexDrafts:{postMessage:window.nativeDraft},mobile:{postMessage(data){if(data.kind==='ready')window.ready=true}}}};
    },sse);
    if(withNativeBridge)await page.addInitScript({path:bridge});
    else await page.addInitScript(()=>{window.codexMobileAdaptive=true});
    await page.goto(origin);
    await page.waitForFunction(()=>window.ready);
    if(withNativeBridge){
      assert.match(await page.locator('meta[name=viewport]').getAttribute('content'),/user-scalable=no/);
      assert.equal(await page.evaluate(()=>getComputedStyle(document.body).touchAction),'pan-x pan-y');
    }
    assert.equal(await page.evaluate(requestKey=>window.codexMobileOpen({threadId:"mobile",turnId:"turn",requestKey}),requestKey),true);
    await page.locator('.question-card').waitFor();
    await page.locator('.approval-card').waitFor();
    await page.locator('.message-text .hljs-keyword').first().waitFor();
    const colors=await page.locator('.message-text code span').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).color));
    assert(new Set(colors).size>=3);
    const quote="草稿\n\n> const a = 'hello'; // note\n\n";
    if(withNativeBridge){
      await page.fill('#prompt','草稿');
      const quoted=await page.evaluate(()=>{
        const input=document.querySelector('#prompt');
        const selection=window.getSelection();
        selection.selectAllChildren(document.querySelector('#conversation .message-text code'));
        const id=window.codexSelection.prepare();
        selection.removeAllRanges();
        const inserted=window.codexSelection.insert(id);
        return {inserted,value:input.value,focused:document.activeElement===input,atEnd:input.selectionStart===input.value.length};
      });
      assert.deepEqual(quoted,{inserted:true,value:quote,focused:true,atEnd:true});
    }else await page.fill('#prompt',quote);
    const mirror=page.locator('#promptHighlight');
    await mirror.waitFor({state:'visible'});
    assert.equal(await mirror.textContent(),quote);
    assert.equal(await mirror.locator('.hljs-quote').count(),1);
    const source='# 标题\n\n> 这是引用\n\n**重点** *文字* `代码` [链接](https://example.org)\n- 示例\n\n~~~js\nalert(1)\n~~~\n<img src=x>\n';
    await page.fill('#prompt',source);
    assert.equal(await mirror.textContent(),source);
    assert.equal(await mirror.locator('img, a, strong, code, h1').count(),0);
    const palette=await mirror.locator('span').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).color));
    assert(new Set(palette).size>=5);
    const ime=await page.evaluate(()=>{
      const input=document.querySelector('#prompt'),mirror=document.querySelector('#promptHighlight');
      input.setSelectionRange(5,5);
      input.dispatchEvent(new CompositionEvent('compositionstart'));
      const native=mirror.hidden && getComputedStyle(input).color!=='rgba(0, 0, 0, 0)';
      input.dispatchEvent(new CompositionEvent('compositionend'));
      return {native,restored:!mirror.hidden,cursor:input.selectionStart};
    });
    assert.deepEqual(ime,{native:true,restored:true,cursor:5});
    const long=('> 中文引文 mixed with English, **重点** 和一段较长的文字。'.repeat(3)+'\n').repeat(12);
    await page.fill('#prompt',long);
    for(const size of [{width:390,height:800},{width:600,height:730},{width:669,height:730},{width:800,height:390},{width:390,height:800}]){
      await page.setViewportSize(size);
      await page.waitForFunction(wide=>document.documentElement.classList.contains('mobile-wide')===wide,size.width>=600);
      const result=await page.evaluate(async()=>{
        const input=document.querySelector('#prompt'),mirror=document.querySelector('#promptHighlight');
        const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        await paint();
        input.scrollTop=100;
        await paint();
        return {visible:!mirror.hidden,scroll:mirror.scrollTop,input:input.scrollTop,
          diff:input.scrollHeight-mirror.scrollHeight,width:input.clientWidth-mirror.clientWidth};
      });
      assert.deepEqual(result,{visible:true,scroll:100,input:100,diff:0,width:0});
      assert.equal(await page.inputValue('#prompt'),long);
      assert.equal(await page.locator('#sidebar').evaluate(el=>el.inert),size.width<600);
      assert.equal(await page.locator('#toggleSidebar').isVisible(),true);
      assert.equal(await page.getAttribute('#toggleSidebar','aria-expanded'),String(size.width>=600));
      assert.equal(await page.locator('.conversation-shell').evaluate(el=>el.inert),false);
      if(size.width>=600){
        const sidebar=await page.locator('#sidebar').boundingBox();
        const chat=await page.locator('.conversation-shell').boundingBox();
        assert(sidebar.width>=209 && sidebar.x+sidebar.width<=chat.x+1);
        const send=await page.locator('.send-button').first().boundingBox();
        assert(send.x+send.width<=size.width);
      }
    }
    await page.fill('#prompt','');
    assert(await mirror.isHidden());
    assert.equal(await page.evaluate(()=>window.__codexWebuiDebug.state.transport),sse?'sse':'ws');
    pages.push(page);
  }
  const [first,second]=pages;
  assert.equal(await second.locator('.question-card input[type=radio]:checked').inputValue(),'Blue');
  assert.equal(await second.locator('.question-card textarea:visible').count(),1);
  await second.locator('.question-card button').click();
  assert.equal(await second.locator('.question-card').count(),1);
  await first.fill('#prompt','Unsent draft\n> quoted');
  await first.evaluate(()=>window.__codexWebuiDebug.startNewTask());
  assert.equal(await first.inputValue('#prompt'),'');
  await first.fill('#prompt','Unrelated draft');
  await first.evaluate(()=>window.__codexWebuiDebug.openThread('mobile'));
  await first.waitForFunction(()=>document.querySelector('#prompt').value==='Unsent draft\n> quoted');
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  await first.setInputFiles('#composerFileInput',{name:'photo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await first.waitForFunction(()=>document.querySelector('#composerImages img')?.naturalWidth);
  await first.reload();
  await first.waitForFunction(()=>window.ready);
  await first.locator('.question-card').waitFor();
  assert.equal(await first.locator('.question-card').count(),1);
  assert.equal(await first.inputValue('#prompt'),'Unsent draft\n> quoted');
  await first.waitForFunction(()=>document.querySelector('#composerImages img')?.naturalWidth);
  assert.equal(await first.evaluate(()=>window.__codexWebuiDebug.state.active?.id),'mobile');
  const foreground = await first.evaluate(async()=>{
    const root=document.querySelector('#conversation');
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const child=root.firstElementChild;
    root.scrollTop=0;
    await frame();
    document.dispatchEvent(new Event('visibilitychange'));
    await frame();
    const painting=root.classList.contains('repainting');
    await frame();
    return {painting,finished:!root.classList.contains('repainting'),same:child===root.firstElementChild,top:root.scrollTop};
  });
  assert.deepEqual(foreground,{painting:true,finished:true,same:true,top:0});
  await first.click('#composerImages .remove-image');
  const form=first.locator('.question-card');
  await form.locator('input[type=radio]').last().check();
  await form.locator('textarea').nth(0).fill('Green');
  await form.locator('textarea').nth(1).fill('Details');
  await form.locator('input[type=password]').fill('test');
  const request=first.waitForRequest(r=>r.url().endsWith('/api/codex/respond'));
  await form.locator('button').click();
  const payload=(await request).postDataJSON();
  for(const page of pages)await page.locator('.question-card').waitFor({state:'detached'});
  assert.equal(await second.evaluate(requestKey=>window.codexMobileOpen({threadId:"mobile",turnId:"turn",requestKey}),requestKey),true);
  assert.equal(await second.locator('.question-card').count(),0);
  assert.equal((await first.request.post(origin+'/api/codex/respond',{data:payload})).status(),400);
  await second.locator('.approval-deny').click();
  for(const page of pages)await page.locator('.approval-card').waitFor({state:'detached'});
  await new Promise(resolve=>setTimeout(resolve,200));
  const answers=readFileSync(join(dir,'answers'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(answers.length,2);
  assert.deepEqual(answers[0].result.answers,{color:{answers:['Green']},detail:{answers:['Details']},password:{answers:['test']}});
  assert.equal(answers[1].id,12);
  await first.evaluate(()=>window.__codexWebuiDebug.notify('item/completed',{
    threadId:'mobile',turnId:'turn',item:{type:'agentMessage',id:'async1',delivery:'async',phase:'final_answer',
      text:'choose',questions:[{title:'Pick a language',options:['Swift','Go']}]}
  }));
  const asyncForm=first.locator('[data-async-question] form');
  assert.equal(await asyncForm.locator('input[type=radio]:checked').inputValue(),'Swift');
  await asyncForm.locator('button').click();
  await first.locator('.question-reply').first().waitFor();
  await first.getByText('extra text',{exact:true}).waitFor();
  assert.equal(await first.locator('.question-reply:visible').count(),1);
  assert.equal(await first.locator('.question-reply strong').first().textContent(),'Swift');
  assert.equal(await first.locator('.user-message:visible').last().textContent(),'extra text');
  assert.equal(await first.locator('.user-message:visible').filter({hasText:'questionItemId'}).count(),0);
  assert.equal(await asyncForm.isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log('PASS: mobile routing, WS/SSE replay, form, approval, stale response rejection, light/dark code colors');
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit')}
  rmSync(dir,{recursive:true,force:true});
}
