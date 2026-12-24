import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:820,height:740},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    window.codexMobileAdaptive = true;
    if (location.protocol.startsWith('http')) localStorage.setItem('codex-webui-project','/recent');
  });
  const threads = ['recent','first','second','third'].map((id,index) => ({
    id, name:'Chat '+id, cwd:index ? '/older' : '/recent',
    status:{type:'idle'}, recencyAt:100-index, updatedAt:100-index,
  }));
  threads[3].recencyAt=threads[2].recencyAt;
  threads[1].status={type:'notLoaded'};
  threads[1].sidebarStatus={type:'active'};
  let releaseRead;
  const reads = [], starts = [];
  await page.routeWebSocket('**/ws', socket => {
    socket.onMessage(raw => {
      const {method,params,id} = JSON.parse(raw);
      const reply = result => socket.send(JSON.stringify({type:'rpc/result',id,result}));
      const thread = threads.find(t => t.id === params.threadId);
      if (method === 'thread/list') return reply({data:threads});
      if (method === 'thread/start') {
        starts.push(params.cwd);
        return reply({thread:{id:'created',cwd:params.cwd,status:{type:'idle'}}});
      }
      if (method === 'thread/read') {
        reads.push(thread.id);
        if (thread.id === 'second') {
          releaseRead = () => reply({thread});
          return;
        }
        return reply({thread});
      }
      if (method === 'thread/turns/list') return reply({data:[{
        id:'turn-'+thread.id, status:'completed', itemsView:'full',
        items:[{id:'reply-'+thread.id,type:'agentMessage',text:'Reply '+thread.id}],
      }]});
      if (method === 'thread/resume') return reply({thread});
      reply({data:[]});
    });
    socket.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899/');
  const row = id => page.locator('.thread-item[data-id="'+id+'"]');
  const layout = () => page.evaluate(() => [...document.querySelectorAll('.sidebar-project-group')].map(group => ({
    project:group.dataset.project, expanded:group.querySelector('button').ariaExpanded,
    rows:[...group.querySelectorAll('.thread-item')].map(r => r.dataset.id),
  })));
  const selected = async id => {
    await page.waitForFunction(id => document.querySelector('#conversation')?.innerText.includes('Reply '+id), id);
    assert.deepEqual(await page.locator('.thread-item.active').evaluateAll(rows=>rows.map(r=>r.dataset.id)),[id]);
    assert.equal(await page.locator('.thread-item[aria-current=true]').getAttribute('data-id'),id);
    assert.equal(await page.locator('#threadTitle').textContent(),'Chat '+id);
    assert.equal(await page.evaluate(()=>window.__codexWebuiDebug.state.active.id),id);
  };
  await page.locator('[data-project="/older"] .sidebar-project-row').tap();
  await page.waitForTimeout(350);
  const spinner=row('first').locator('.thread-working-spinner');
  assert.equal(await spinner.isVisible(),true);
  delete threads[1].sidebarStatus;
  await page.evaluate(()=>window.__codexWebuiDebug.loadInitial());
  await spinner.waitFor({state:'hidden'});
  assert.deepEqual(reads,[]);
  threads[1].status={type:'idle'};
  const before = await layout();
  const position = await row('first').boundingBox();
  await row('first').tap();
  await selected('first');
  assert.deepEqual(await layout(),before,'selecting a thread must not move projects or collapse siblings');
  assert.equal((await row('first').boundingBox()).y,position.y);
  await row('second').tap();
  await row('third').tap();
  await selected('third');
  assert.deepEqual(reads,['first','second','third']);
  releaseRead();
  await page.evaluate(async thread => {
    const api=window.__codexWebuiDebug;
    api.notify('thread/started',{thread});
  }, threads[3]);
  assert.deepEqual(await layout(),before,'rejoining a known thread must not promote it');
  [threads[2],threads[3]]=[threads[3],threads[2]];
  await page.evaluate(()=>window.__codexWebuiDebug.loadInitial());
  await selected('third');
  assert.deepEqual(await layout(),before,'ties in recency should not reshuffle on refresh');
  // A genuinely newer turn from the server still changes recency order.
  threads[2].recencyAt=101;
  threads.unshift(...threads.splice(2,1));
  await page.evaluate(()=>window.__codexWebuiDebug.loadInitial());
  const after = await layout();
  assert.equal(after[0].project,'/older');
  assert.deepEqual(after[0].rows,['third','first','second']);
  await selected('third');
  // A project can contain chats in other worktrees. Start from the registered
  // root even when the folder is collapsed and a different chat is selected.
  threads.push({id:'tree',name:'Worktree',cwd:'/worktrees/example',status:{type:'idle'},
    sidebarProject:{id:'example',name:'Example project with a very long name',root:'/example'}});
  await page.evaluate(()=>window.__codexWebuiDebug.loadInitial());
  await page.setViewportSize({width:375,height:740});
  const toggle=page.locator('#toggleSidebar');
  await toggle.tap();
  const project=page.locator('[data-project="project:example"]');
  const create=project.locator('.sidebar-project-new');
  const chevron=project.locator('.sidebar-project-chevron');
  await create.waitFor();
  await page.waitForTimeout(350);
  const plus=await create.boundingBox(), arrow=await chevron.boundingBox();
  assert.ok(plus.width>=40 && plus.x+plus.width<arrow.x);
  await chevron.tap();
  assert.equal(await project.locator('.sidebar-project-row').getAttribute('aria-expanded'),'true');
  await chevron.tap();
  await create.tap();
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  assert.equal(await project.locator('.sidebar-project-row').getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('#projectPath').textContent(),'/example');
  assert.equal(await page.locator('.thread-item.active').count(),0);
  assert.deepEqual(starts,[]);
  await page.locator('#prompt').fill('New chat in project');
  await page.locator('#composer').evaluate(form=>form.requestSubmit());
  await page.waitForFunction(()=>window.__codexWebuiDebug.state.active?.id==='created');
  assert.deepEqual(starts,['/example']);
  assert.equal(await project.locator('.thread-item.active').getAttribute('data-id'),'created');
  assert.equal(await project.locator('.sidebar-project-row').getAttribute('aria-expanded'),'true');
  await toggle.tap();
  await page.locator('[data-project="/recent"] .sidebar-project-new').tap();
  assert.equal(await page.locator('#projectPath').textContent(),'/recent');
  assert.deepEqual(starts,['/example']);
  console.log('PASS: stable sidebar selection, late reads, resumed threads and new activity',engine.name());
} finally {
  await browser.close();
}
