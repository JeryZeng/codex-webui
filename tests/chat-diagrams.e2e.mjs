import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const base = process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899';
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:375,height:740},isMobile:true,hasTouch:true,
    colorScheme:engine===webkit?'dark':'light',locale:'zh-CN'});
  page.setDefaultTimeout(8500);
  const errors = [], requests = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{if (req.url().includes('mermaid.min.js')) requests.push(req.url());});
  const flow = 'flowchart TB\n  U[用户] --> MIC[麦克风]\n  MIC --> A\n  subgraph A["语音 · 独立 Docker"]\n    B[识别] --> C[回答]\n  end';
  await page.route('**/api/files/download?*',route=>route.fulfill({
    contentType:'text/plain',body:'~~~mermaid\n'+flow+'\n~~~\n\n~~~js\nconst value = 1;\n~~~',
  }));
  await page.routeWebSocket('**/ws',ws=>{
    ws.onMessage(raw=>{
      const {id}=JSON.parse(raw);
      ws.send(JSON.stringify({type:'rpc/result',id,result:{data:[]}}));
    });
    ws.send(JSON.stringify({type:'bridge/status',status:'connected'}));
  });
  await page.goto(base);
  await page.waitForFunction(()=>window.__codexWebuiDebug?.state.connected);
  await page.evaluate(()=>{window.__codexWebuiDebug.state.active={id:'chat',cwd:'/work',turns:[]};});
  const append = delta => page.evaluate(delta=>window.__codexWebuiDebug.notify('item/agentMessage/delta',{
    threadId:'chat',turnId:'turn',itemId:'message',delta,
  }),delta);
  await append('~~~js\n'+flow+'\n~~~\n\n~~~mermaid\n'+flow);
  assert.equal(requests.length,0);
  await append('\n~~~\n\n');
  const charts = page.locator('#conversation .mermaid-block');
  const first = charts.first();
  await first.locator('img.diagram').waitFor();
  assert.ok(await first.locator('img').evaluate(img=>img.naturalWidth>0 && img.height>40));
  await first.locator('header button').first().click();
  assert.equal(await first.locator('pre').innerText(),flow);
  await append('~~~\nflowchart LR\nA[Start] --> B[Second step] --> C[Another step] --> D[Finish]\n~~~\n\n~~~mermaid\ninvalid\n~~~\n\n[Readme](/work/guide.md)');
  assert.ok(await first.locator('pre').isVisible());
  await first.locator('header button').first().click();
  await charts.nth(1).locator('img.diagram').waitFor();
  assert.ok(await charts.nth(1).locator('.diagram-view').evaluate(el=>el.scrollWidth>el.clientWidth));
  assert.equal(await charts.count(),3);
  await charts.last().getByText(/无法绘制|Could not render/).waitFor();
  assert.equal(await charts.last().locator('pre').innerText(),'invalid');
  assert.equal(await page.locator('#conversation .mermaid-block svg').count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.getByRole('link',{name:'Readme',exact:true}).click();
  await page.locator('#filePreviewContent .diagram').waitFor();
  assert.equal((await page.locator('#filePreviewContent pre:visible').innerText()).trimEnd(),'const value = 1;');
  assert.deepEqual(requests,[base+'/vendor/mermaid.min.js']);
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),'lazy rendering, streaming, source toggle, wide diagrams, fallback and Markdown links');
} finally { await browser.close(); }
