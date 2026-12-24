import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const base = process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899';
const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:360,height:704},isMobile:true,hasTouch:true,colorScheme:'dark'});
  page.setDefaultTimeout(10000);
  const errors = [], requests = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    const url = new URL(route.request().url());
    if (url.origin !== base) { requests.push(url.hostname); return route.abort(); }
    if (url.pathname === '/api/images/local') {
      requests.push(url);
      return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
    }
    return route.continue();
  });
  await page.goto(base+'/markdown-preview.html');
  const render = async (source,path,cwd,runtime) => {
    const url = new URL('/api/files/download',base);
    url.search = new URLSearchParams({path,cwd,runtime});
    return page.evaluate(([text,file])=>window.renderMarkdownFile(text,file),[source,url.href]);
  };
  const source = [
    '# 示例','> **加粗** 和 [链接](../other.md#L3-L6)','',
    '| 文件 | 状态 | 说明 | 日期 | 总数 |','|---|:---:|---|---|---:|','| `x.ts` | ✅ | 中文 | 今天 | 42 |','',
    '- [x] 已完成','- [ ] 进行中','',
    '~~~ts','const total = 123; // '+'long '.repeat(80),'~~~','',
    '公式 $a^2 + b^2$','', '$$x=3$$','',
    '![图片](./img/pic%20one.png)','',
    '~~~mermaid','flowchart LR','A[开始] --> B[完成]','~~~','',
    '~~~mermaid','sequenceDiagram','A->>B: ping','~~~',
    '<script>window.evil=true</script>','',
    '<img src="https://example.invalid/leak" onerror="window.evil=true">','',
    '[JS](javascript:alert(1)) ![remote](https://example.invalid/image.png)'
  ].join('\n');
  assert.ok(await render(source,'docs/guide.md','D:/Projects/示例','windows'));
  assert.equal(await page.locator('table tr').count(),2);
  assert.equal(await page.locator('td').last().innerText(),'42');
  assert.equal(await page.locator('input[type=checkbox]:checked:disabled').count(),1);
  assert.equal(await page.locator('pre .hljs-keyword').first().innerText(),'const');
  assert.equal(await page.locator('.katex').count(),2);
  const link = new URL(await page.getByText('链接',{exact:true}).getAttribute('href'));
  assert.equal(decodeURIComponent(link.searchParams.get('path')),'docs/../other.md');
  assert.equal(link.searchParams.get('runtime'),'windows');
  assert.equal(link.searchParams.get('start'),'3');
  assert.equal(link.searchParams.get('end'),'6');
  await page.waitForFunction(()=>document.querySelector('a img')?.naturalWidth);
  assert.equal(requests.length,1);
  assert.equal(decodeURIComponent(requests[0].searchParams.get('path')),'docs/./img/pic one.png');
  await page.waitForFunction(()=>document.querySelectorAll('.diagram').length===2);
  assert.ok(await page.locator('.diagram').evaluateAll(nodes=>nodes.every(n=>n.naturalWidth>0 && n.width>30)));
  assert.ok(await page.locator('table').evaluate(el=>el.parentNode.scrollWidth>el.parentNode.clientWidth));
  assert.ok(await page.locator('pre').first().evaluate(el=>el.scrollWidth>el.clientWidth));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.equal(await page.locator('article script,article [onerror],a[href^="javascript:"]').count(),0);
  assert.ok(await page.evaluate(()=>!window.evil));
  await page.setViewportSize({width:740,height:720});
  await page.emulateMedia({colorScheme:'light'});
  await render('[子文档](next.md)\n\n~~~mermaid\nnot a diagram\n~~~','/home/demo/readme.md','/home','wsl');
  await page.getByText(/无法绘制/).waitFor();
  const next = new URL(await page.getByText('子文档').getAttribute('href'));
  assert.equal(decodeURIComponent(next.searchParams.get('path')),'/home/demo/next.md');
  assert.equal(next.searchParams.get('runtime'),'wsl');
  assert.equal(await page.locator('pre').innerText(),'not a diagram');
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),'Markdown tables, code, math, diagrams, links, images and content isolation');
} finally { await browser.close(); }
