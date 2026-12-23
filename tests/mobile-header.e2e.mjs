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
    api.syncTurnSnapshot({ id: 'turn', status: 'inProgress', itemsView: 'full', items: [] });
    document.querySelector('#threadTitle').textContent = '窄屏下的长标题 / A long conversation title';
    document.querySelector('#threadPath').textContent = '~/projects/codex-webui/very-long-directory-name';
  });
  await page.waitForSelector('#sendButton[data-submit-mode=stop] rect');
  for (const width of [382, 320, 375, 430, 591, 600, 601, 680, 950]) {
    await page.setViewportSize({ width, height: 678 });
    await page.waitForFunction(wide => document.documentElement.classList.contains('mobile-wide') === wide, width >= 680);
    const metrics = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const button = rect('#sendButton'), square = rect('#sendButton rect');
      const heading = rect('.thread-heading'), title = rect('#threadTitle'), path = rect('#threadPath');
      const brand = document.querySelector('#productModeButton strong');
      const hint = document.querySelector('#threadReadHint');
      hint.hidden = false;
      const hintFits = hint.getBoundingClientRect().right <= heading.right;
      hint.hidden = true;
      return {
        hintFits, brandOverflow: brand.scrollWidth - brand.clientWidth,
        dx: square.x + square.width / 2 - button.x - button.width / 2,
        dy: square.y + square.height / 2 - button.y - button.height / 2,
        titleWidth: title.width, pathWidth: path.width, pathHeight: path.height,
        fits: title.left >= heading.left && title.right <= heading.right &&
          (!path.width || (path.right <= heading.right && path.left >= title.right)) &&
          heading.right <= rect('.top-actions').left && rect('.top-actions').right <= innerWidth,
      };
    });
    assert.equal(metrics.brandOverflow, 0, `Codex truncated at ${width}px`);
    assert.ok(metrics.fits && metrics.hintFits && metrics.titleWidth > 0 && metrics.pathHeight < 24);
    assert.ok(Math.abs(metrics.dx) < 0.1 && Math.abs(metrics.dy) < 0.1);
    if (width <= 600) assert.equal(metrics.pathWidth, 0);
    else assert.ok(metrics.pathWidth > 0);
  }
  console.log(`PASS: ${engine.name()} mobile header and stop button layout`);
} finally {
  await browser.close();
}
