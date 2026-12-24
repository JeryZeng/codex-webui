import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { join } from 'node:path';
import { launchOptions, root } from '../../tests/browser-runtime.mjs';

const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
const browser = await engine.launch(launchOptions());
try {
  const page = await browser.newPage({viewport:{width:382,height:678}, isMobile:true, hasTouch:true});
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.menus = [];
    window.webkit = {messageHandlers:{mobile:{postMessage:body => window.menus.push(body)}}};
  });
  await page.addInitScript({path:join(root,'ios/App/Bridge.js')});
  await page.route('https://example.test/', route => route.fulfill({contentType:'text/html', body:`
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>body{font:18px/1.6 sans-serif}.user-message{white-space:pre-wrap}</style>
    <div id="conversation"><div class="message-text">
      <p>Before <strong>中文</strong> after</p><p>Another paragraph</p>
      <pre><code>const long_name = 42;</code></pre>
      <a href="#link">Example</a><button>Button</button>
    </div><div class="user-message">First\n\nSecond line\nwrap\n\nThird</div></div>
    <textarea id="prompt">Draft</textarea>`}));
  await page.goto('https://example.test/');
  const tap = (selector, offset, count, gesture) => page.evaluate(({selector,offset,count,gesture}) => {
    const el = document.querySelector(selector);
    const range = document.createRange();
    range.setStart(el.firstChild,offset);
    range.setEnd(el.firstChild,offset+1);
    const r = range.getBoundingClientRect();
    const point = {clientX:r.left+r.width*0.75,clientY:r.top+r.height/2};
    function fire(type,touches) {
      const event = new Event(type,{bubbles:true,cancelable:true});
      Object.assign(event,{touches,changedTouches:[point]});
      el.dispatchEvent(event);
    }
    for (let i=0;i<count;i++) {
      fire('touchstart',gesture==='pinch'?[point, point]:[point]);
      if (gesture==='drag') fire('touchmove',[{...point,clientX:point.clientX+35}]);
      fire('touchend',[]);
    }
  }, {selector,offset,count,gesture});
  async function consume(expected,action) {
    await page.waitForFunction(()=>window.menus.length);
    const messages=await page.evaluate(()=>window.menus.splice(0));
    assert.equal(messages.length,1);
    assert.deepEqual(Object.keys(messages[0]).sort(),['id','kind','x','y']);
    assert.equal(messages[0].kind,'selectionMenu');
    assert.equal(await page.evaluate(()=>window.getSelection().toString()),expected);
    const value=await page.evaluate(({action,id})=>window.codexSelection[action](id),{action,id:messages[0].id});
    assert.equal(value,action==='insert'?true:expected);
    assert.equal(await page.evaluate(id=>window.codexSelection.takeCopy(id),messages[0].id),null);
  }
  await tap('strong',1,2);
  await consume('中文','insert');
  assert.equal(await page.inputValue('#prompt'),'Draft\n\n> 中文\n\n');
  await tap('strong',0,3);
  await consume('Before 中文 after','takeCopy');
  await tap('code',9,2);
  await consume('long_name','takeCopy');
  await tap('.user-message',9,3);
  await consume('Second line\nwrap','takeCopy');
  await tap('a',1,2);
  await tap('button',1,2);
  await tap('strong',1,2,'drag');
  await tap('strong',1,2,'pinch');
  await tap('strong',1,1);
  await page.waitForTimeout(380);
  assert.equal(await page.evaluate(()=>window.menus.length),0);
  await tap('strong',1,2);
  await page.evaluate(()=>document.querySelector('#conversation').replaceChildren());
  await page.waitForTimeout(380);
  assert.equal(await page.evaluate(()=>window.menus.length),0);
  await page.evaluate(() => {
    document.body.innerHTML = `<button data-image-src=""><img width="36" height="36" src="data:image/png;base64,AAAA"></button>
      <a data-file-preview="/api/files/download?path=test.html" href="#file-reference">test.html</a>
      <button data-image-src="/api/images/local?path=test.png">Local</button>`;
    window.bubbled = 0;
    document.addEventListener('click', () => window.bubbled++);
  });
  await page.tap('img');
  await page.tap('a');
  await page.tap('button:last-child');
  assert.deepEqual(await page.evaluate(() => window.menus.splice(0)), [
    {kind:'inlineImage',base64:'AAAA'},
    {kind:'file',url:'https://example.test/api/files/download?path=test.html',start:0,end:0},
    {kind:'file',url:'https://example.test/api/images/local?path=test.png',start:0,end:0}
  ]);
  assert.equal(await page.evaluate(() => window.bubbled),0);
  await page.evaluate(() => document.querySelector('img').click());
  assert.equal(await page.evaluate(() => window.menus.length),0);
  assert.deepEqual(errors,[]);
  console.log('PASS',engine.name(),'message taps, menu actions, ignored gestures and navigation');
} finally {
  await browser.close();
}
