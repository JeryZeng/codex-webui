import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { launchOptions, root } from './browser-runtime.mjs';

const port = await new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const {port} = probe.address();
    probe.close(() => resolve(port));
  });
});
const base = 'http://127.0.0.1:' + port;
const fixture = mkdtempSync(join(tmpdir(), 'webui-create-folder-'));
const home = join(fixture, 'home');
const cwd = join(home, 'projects');
mkdirSync(join(cwd, 'existing'), {recursive:true});
const server = Bun.spawn(['bun','--no-env-file','run','server.ts'], {
  cwd:root, stdout:'ignore', stderr:'ignore',
  env:{...process.env, HOME:home, CODEX_HOME:join(home,'.codex'), CODEX_WEBUI_CWD:cwd,
    HOST:'127.0.0.1', PORT:String(port), CODEX_WEBUI_PROJECTLESS:'false'},
});
let browser;
try {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(base + '/api/health')).ok) break; } catch {}
    await Bun.sleep(100);
  }
  const outside = await fetch(base + '/api/folders', {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({path:fixture, name:'outside'}),
  });
  assert.equal(outside.status, 403);
  browser = await chromium.launch(launchOptions());
  const page = await browser.newPage({viewport:{width:1024,height:760}, locale:'zh-CN'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.waitForFunction(() => globalThis.__codexWebuiDebug?.state.config?.defaultCwd);
  await page.click('#composerProjectButton');
  await page.click('#folderList .folder-item');
  const add = page.getByRole('button', {name:'新建文件夹'});
  const name = page.locator('#folderName');
  await page.fill('#folderPathInput', join(cwd, 'existing'));
  assert.ok(await add.isDisabled());
  await page.fill('#folderPathInput', cwd);
  await add.click();
  assert.ok(await page.isDisabled('#folderConfirm'));
  assert.ok(await page.isDisabled('#folderCreate'));
  await name.fill('discard');
  await name.press('Escape');
  assert.ok(await page.isVisible('#folderDialog'));
  assert.ok(await name.isHidden());
  await add.click();
  await name.fill('existing');
  await name.press('Enter');
  await page.getByText('已存在同名文件或文件夹。').waitFor();
  assert.equal(await name.inputValue(), 'existing');
  await name.fill('../escape');
  await page.click('#folderCreate');
  await page.getByText(/请输入单个文件夹名称/).waitFor();
  assert.deepEqual(readdirSync(cwd), ['existing']);
  await page.setViewportSize({width:360,height:680});
  assert.ok(await page.locator('#folderDialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await name.fill('新项目 A');
  await name.press('Enter');
  await name.waitFor({state:'hidden'});
  assert.deepEqual(readdirSync(cwd).sort(), ['existing','新项目 A']);
  assert.equal(await page.textContent('#folderList .selected'), '新项目 A');
  assert.equal(await page.textContent('#folderSelection'), join(cwd, '新项目 A'));
  assert.equal(await page.textContent('#projectName'), 'projects');
  await page.click('#folderConfirm');
  assert.equal(await page.textContent('#projectName'), '新项目 A');
  await page.click('#composerProjectButton');
  await add.click();
  await name.fill('child');
  await page.click('#folderCreate');
  await name.waitFor({state:'hidden'});
  assert.deepEqual(readdirSync(join(cwd, '新项目 A')), ['child']);
  assert.deepEqual(errors, []);
  console.log('Folder creation and workspace selection passed');
} finally {
  await browser?.close();
  server.kill();
  await server.exited;
  rmSync(fixture, {recursive:true, force:true});
}
