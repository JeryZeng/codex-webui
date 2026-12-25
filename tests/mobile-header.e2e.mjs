import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({
    viewport: { width: 382, height: 678 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  });
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => { window.codexMobileAdaptive = true; });
  await page.routeWebSocket('**/ws', ws => {
    ws.onMessage(raw => {
      const { id } = JSON.parse(raw);
      ws.send(JSON.stringify({ id, type: 'rpc/result', result: { data: [] } }));
    });
    ws.send(JSON.stringify({ type: 'bridge/status', status: 'connected' }));
  });
  await page.goto(process.env.CODEX_WEBUI_TEST_URL || 'http://127.0.0.1:8899');
  await page.waitForFunction(() => window.__codexWebuiDebug?.state.connected);
  await page.evaluate(() => {
    const api = window.__codexWebuiDebug;
    api.state.active = { id: 'test', turns: [] };
    api.notify('turn/started', { turn: { id: 'turn', startedAtMs: Date.now() - 452000 } });
    api.notify('item/completed', { turnId: 'turn', item: {
      id: 'question', type: 'userMessage', content: [{ type: 'text', text: '请展示示例代码' }],
    } });
    api.notify('item/completed', { turnId: 'turn', item: {
      id: 'example', type: 'agentMessage', phase: 'commentary',
      text: '示例 Example\n\n| 名称 | 值 |\n| --- | --- |\n| 版本 | 1 |\n\n```js\nconst path = "' + 'example/'.repeat(30) + '";\n```',
    } });
    api.notify('item/started', { turnId: 'turn', item: {
      id: 'cmd', type: 'commandExecution', command: 'bun test ' + 'path/to/a/very-long-test.ts '.repeat(10),
    } });
    document.querySelector('#threadTitle').textContent = '窄屏下的长标题 / A long conversation title';
    document.querySelector('#threadPath').textContent = '~/projects/codex-webui/very-long-directory-name';
  });
  await page.waitForSelector('#sendButton[data-submit-mode=stop] rect');
  for (const width of [382, 320, 375, 430, 599, 600, 601, 669, 680, 950]) {
    await page.setViewportSize({ width, height: 678 });
    await page.waitForFunction(wide => document.documentElement.classList.contains('mobile-wide') === wide, width >= 600);
    const metrics = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const button = rect('#sendButton'), square = rect('#sendButton rect');
      const working = document.querySelector('.turn-working');
      const spinner = working.querySelector('.turn-working-spinner');
      const preview = working.querySelector('.working-title');
      const heading = rect('.thread-heading'), title = rect('#threadTitle'), path = rect('#threadPath');
      const brand = document.querySelector('#productModeButton strong');
      const badge = document.querySelector('#productModeButton small');
      const hint = document.querySelector('#threadReadHint');
      hint.hidden = false;
      const hintFits = hint.getBoundingClientRect().right <= heading.right;
      hint.hidden = true;
      return {
        sizes: ['.user-message', '.message-text p', '.message-text pre code', '.message-text td', '#prompt']
          .map(selector => getComputedStyle(document.querySelector(selector)).fontSize),
        conversationOverflow: document.querySelector('#conversation').scrollWidth - rect('#conversation').width,
        spinner: [spinner.offsetWidth, spinner.offsetHeight],
        previewClipped: preview.scrollWidth > preview.clientWidth,
        clockFits: rect('.turn-working time').right <= rect('.turn-working').right + 1,
        bottomGap: innerHeight - rect('#composer').bottom,
        hintFits, brandOverflow: brand.scrollWidth - brand.clientWidth,
        brandVisible: brand.clientWidth > 0 || (badge?.clientWidth > 0 && badge.scrollWidth === badge.clientWidth),
        dx: square.x + square.width / 2 - button.x - button.width / 2,
        dy: square.y + square.height / 2 - button.y - button.height / 2,
        titleWidth: title.width, pathWidth: path.width, pathHeight: path.height,
        fits: title.left >= heading.left && title.right <= heading.right &&
          (!path.width || (path.right <= heading.right && path.left >= title.right)) &&
          heading.right <= rect('.top-actions').left && rect('.top-actions').right <= innerWidth,
      };
    });
    assert.deepEqual(metrics.sizes, ['15px', '15px', '14px', '14px', '16px'], `Reading sizes at ${width}px`);
    assert.ok(metrics.conversationOverflow <= 1, `Conversation overflow at ${width}px`);
    if (width === 382) assert.ok(metrics.previewClipped, 'Long command should be truncated');
    assert.ok(metrics.clockFits);
    assert.deepEqual(metrics.spinner, [14, 14], `Working spinner at ${width}px`);
    assert.equal(metrics.bottomGap, 4, `Composer gap at ${width}px`);
    assert.equal(metrics.brandOverflow, 0, `Codex truncated at ${width}px`);
    assert.ok(metrics.brandVisible, `Missing product or environment at ${width}px`);
    assert.ok(metrics.fits && metrics.hintFits && metrics.titleWidth > 0 && metrics.pathHeight < 24);
    assert.ok(Math.abs(metrics.dx) < 0.1 && Math.abs(metrics.dy) < 0.1);
    if (width <= 600) assert.equal(metrics.pathWidth, 0);
    else assert.ok(metrics.pathWidth > 0);
  }
  // Simulate the native keyboard guide shrinking and restoring the WebView.
  await page.focus('#prompt');
  for (const height of [290, 678]) {
    await page.setViewportSize({ width: 382, height });
    await page.waitForFunction(h => innerHeight === h && document.querySelector('#composer').getBoundingClientRect().bottom === h - 4, height);
  }
  console.log(`PASS: ${engine.name()} mobile header, working indicator and composer layout`);
} finally {
  await browser.close();
}
