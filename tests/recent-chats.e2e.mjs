import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {chromium,webkit} from 'playwright';
import {launchOptions} from './browser-runtime.mjs';

const engine = process.env.BROWSER==='webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
const base = process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899';
const remote = 'r'+'a'.repeat(20);
try {
  const page = await browser.newPage({viewport:{width:385,height:780},isMobile:true,hasTouch:true,locale:'zh-CN'});
  page.setDefaultTimeout(7000);
  const errors=[], reads=[], recents=[];
  page.on('pageerror',error=>errors.push(error.message));
  const chats = env => Array.from({length:65},(_,n)=>({
    id:'t'+n,name:env+' chat '+n,cwd:'/'+env+'/project'+n,
    recencyAt:Math.floor(Date.now()/1000)-(env==='windows'?0:100)-n,
    status:n===2 || n===25 ? {type:'active'} :
      n===57 ? {type:'active',activeFlags:['waitingOnApproval']} : {type:'notLoaded'},
  }));
  await page.addInitScript(() => {
    window.codexMobileAdaptive=true;
    if (location.protocol.startsWith('http') && !sessionStorage.testReady) {
      localStorage.setItem('windows:codex-webui-active-thread','t1');
      sessionStorage.testReady='1';
    }
  });
  await page.route(url=>url.pathname==='/',async route=>{
    const response=await route.fetch({url:base+'/'});
    const env=new URL(route.request().url()).searchParams.get('runtime')||'wsl';
    const html=(await response.text()).replace(/(<meta name="webui-config" content=")([^"]+)/,(_,head,raw)=>{
      const config=JSON.parse(decodeURIComponent(raw));
      Object.assign(config,{runtime:env,hasWindows:true,remotes:[{name:'Router',environments:[{id:remote,name:'Home',docker:true}]}]});
      return head+encodeURIComponent(JSON.stringify(config));
    });
    await route.fulfill({response,body:html});
  });
  let offline=false;
  await page.route('**/api/rpc?runtime=*',async route=>{
    const env=new URL(route.request().url()).searchParams.get('runtime');
    const {method,params}=route.request().postDataJSON();
    recents.push(env);
    if (env===remote && offline) return route.fulfill({status:502});
    if (env===remote && method==='host/threads/recent') return route.fulfill({json:{error:'RPC method is not available to browser clients'}});
    const items=chats(env);
    if (params.searchTerm) return route.fulfill({json:{result:{data:items.filter(t=>t.name.includes(params.searchTerm))}}});
    const data=params.cursor ? items.slice(50) : items.slice(0,50);
    if (method==='host/threads/recent') data.push(items[57]);
    await route.fulfill({json:{result:{data,nextCursor:params.cursor?null:'next'}}});
  });
  await page.routeWebSocket(/\/ws(\?|$)/,socket=>{
    const env=new URL(socket.url()).searchParams.get('runtime')||'wsl';
    socket.onMessage(raw=>{
      const {id,method,params,acceptEncoding}=JSON.parse(raw);
      let result={data:[]};
      if (method==='thread/list') result={data:chats(env).slice(0,50)};
      if (method==='thread/read') {
        reads.push([env,params.threadId]);
        result={thread:chats(env).find(t=>t.id===params.threadId)};
      }
      if (env==='windows' && method==='thread/turns/list' && params.threadId==='t3' && params.limit===5) {
        assert.equal(acceptEncoding,'gzip');
        const answer={id:'reply',type:'agentMessage',text:'History received',phase:'final_answer'};
        const turn={id:'turn',status:'completed',items:[answer]};
        socket.send(gzipSync(JSON.stringify({type:'rpc/result',id,result:{data:[turn]}})));
        return;
      }
      socket.send(JSON.stringify({type:'rpc/result',id,result}));
    });
    socket.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(base);
  const open=async()=>{if(await page.getAttribute('#toggleSidebar','aria-expanded')==='false')await page.tap('#toggleSidebar')};
  await open();
  await page.locator('#threadList .thread-item').first().waitFor({state:'attached'});
  assert.equal(await page.isVisible('#newTask'),true);
  assert.deepEqual(recents,[]);
  await page.tap('#recentTab');
  const group=env=>page.locator('[data-runtime-id="'+env+'"]');
  const row=(env,id)=>group(env).locator('[data-id="'+id+'"]');
  await row(remote,'t57').waitFor();
  assert.equal(await page.isVisible('#newTask'),false);
  assert.equal(await page.isVisible('#projectButton'),false);
  assert.equal(await page.locator('.recent-group').first().getAttribute('data-runtime-id'),'windows');
  assert.deepEqual(await group('windows').locator('.recent-thread').evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),
    ['t0','t1','t2','t3','t4','t25','t57']);
  assert.equal(await group('windows').locator('.recent-waiting').count(),1);
  await group('windows').locator('.recent-heading').tap();
  assert.equal(await row('windows','t0').count(),0);
  await group('windows').locator('.recent-heading').tap();
  await group('windows').locator('.recent-more').tap();
  assert.equal(await group('windows').locator('.recent-thread').count(),17);
  for (let n=0;n<4;n++) await group('windows').locator('.recent-more').tap();
  await row('windows','t55').waitFor();
  assert.equal(await group('windows').locator('.recent-thread').count(),57);
  await row('wsl','t3').tap();
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active?.id==='t3');
  await page.fill('#prompt','WSL draft');
  await open();
  // Capture the outgoing document in the same click, before any network
  // response or the reload needed for a new runtime.
  await row('windows','t3').evaluate(node=>node.addEventListener('click',()=>{
    const notice=document.querySelector('#conversation [data-notice=pending]');
    if(notice?.getClientRects().length)sessionStorage.opening=document.querySelector('#threadTitle').textContent;
  },{once:true}));
  await row('windows','t3').tap();
  await page.getByText('History received',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>sessionStorage.opening),'windows chat 3');
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.config.runtime==='windows' && window.__codexWebuiDebug.state.active?.id==='t3');
  await open();
  assert.equal(await page.getAttribute('#recentTab','aria-selected'),'true');
  assert.equal(await page.inputValue('#prompt'),'');
  assert.equal(await row('windows','t3').getAttribute('aria-current'),'true');
  assert.equal(await row('wsl','t3').getAttribute('aria-current'),null);
  assert(!reads.some(([env,id])=>env==='windows'&&id==='t1'));
  await page.tap('#projectsTab');
  await page.locator('#threadList .thread-item.active').waitFor();
  assert.equal(await page.textContent('#threadList .thread-item.active .thread-name'),'windows chat 3');
  assert.equal(await page.isVisible('#newTask'),true);
  await page.tap('#recentTab');
  await row('wsl','t3').tap();
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.config.runtime==='wsl' && document.querySelector('#prompt').value==='WSL draft');
  await open();
  offline=true;
  await page.evaluate(()=>window.dispatchEvent(new Event('webui-environments')));
  await group(remote).locator('[data-key$=":retry"]').waitFor();
  assert.equal(await row(remote,'t0').count(),1);
  await page.tap('#sidebarSearchButton');
  await page.fill('#threadSearch','windows chat 24');
  await row('windows','t24').waitFor();
  assert.equal(await page.locator('.recent-thread').count(),1);
  await page.fill('#threadSearch','wsl chat 61');
  await row('wsl','t61').waitFor();
  await row('wsl','t61').tap();
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active?.id==='t61');
  await open();
  await page.tap('#projectsTab');
  await page.locator('#threadList .thread-item.active[data-id=t61]').waitFor();
  offline=false;
  await page.tap('#recentTab');
  await row(remote,'t4').tap();
  await page.waitForFunction(id=>window.__codexWebuiDebug?.state.config.runtime===id && window.__codexWebuiDebug.state.active?.id==='t4',remote);
  await open();
  await page.tap('#projectsTab');
  assert.equal(await page.textContent('#threadList .thread-item.active .thread-name'),remote+' chat 4');
  // A new browser session has no sessionStorage, but retains its sidebar choice.
  const reopen=async tab=>{
    await page.evaluate(()=>sessionStorage.clear());
    await page.reload();
    await page.waitForFunction(()=>window.__codexWebuiDebug?.state.threads.length);
    await open();
    await page.locator('#'+tab+'Tab[aria-selected=true]').waitFor();
  };
  await page.tap('#recentTab');
  await reopen('recent');
  await row(remote,'t4').waitFor();
  await page.tap('#projectsTab');
  await reopen('projects');
  assert.equal(await page.isVisible('#newTask'),true);

  // Model an iOS tunnel reconnect with an empty WebView store.
  let nativeTab='recent';
  await page.exposeFunction('sidebarPreference',({key,value})=>{
    if(key!=='thread:@chat-tab')return '';
    if(value!==undefined)nativeTab=value;
    return nativeTab;
  });
  await page.addInitScript(()=>{
    window.webkit={messageHandlers:{codexDrafts:{postMessage:window.sidebarPreference}}};
  });
  await page.evaluate(()=>localStorage.clear());
  await reopen('recent');
  await page.tap('#projectsTab');
  assert.equal(nativeTab,'projects');
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),'grouping, activity, pagination, legacy agents, offline, search, navigation and drafts');
} finally {await browser.close()}
