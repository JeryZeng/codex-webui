(() => {
  window.codexMobileAdaptive = true;
  const send = payload => window.webkit.messageHandlers.mobile.postMessage(payload);
  // The selection can disappear as soon as the native edit menu is dismissed.
  let pendingQuote, expiry;
  function resetQuote() {
    clearTimeout(expiry);
    pendingQuote = null;
  }
  window.codexSelection = {
    prepare() {
      const selection = window.getSelection();
      const prompt = document.querySelector('#prompt');
      if (!prompt || !selection?.rangeCount || selection.isCollapsed) return null;
      const previous = pendingQuote;
      resetQuote();
      const node = selection.getRangeAt(0).commonAncestorContainer;
      const owner = node instanceof Element ? node : node.parentElement;
      const message = owner?.closest('#conversation .message-text, #conversation .user-message');
      if (!message || owner.closest('textarea,input,[contenteditable="true"],.question-card')) return null;
      const text = selection.toString().replace(/\r\n?/g, '\n');
      if (!text.trim()) return null;
      const id = previous?.message === message && previous.text === text
        ? previous.id : (crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-"));
      pendingQuote = {id, message, text, prompt};
      return id;
    },
    insertCurrent() {
      const id = this.prepare() ?? pendingQuote?.id;
      return this.insert(id);
    },
    reset() { resetQuote(); cancelTaps(); },
    takeCopy(id) {
      if (pendingQuote?.id !== id || !pendingQuote?.message.isConnected) return null;
      const text = pendingQuote.text;
      resetQuote();
      window.getSelection()?.removeAllRanges();
      return text;
    },
    insert(id) {
      if (!pendingQuote || pendingQuote.id !== id) return false;
      const {message, text, prompt} = pendingQuote;
      resetQuote();
      if (!message.isConnected || !prompt.isConnected || prompt.disabled || prompt.readOnly) return false;
      const draft = prompt.value;
      const gap = !draft || draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n';
      const quote = text.split('\n').map(line => '> ' + line).join('\n');
      window.getSelection()?.removeAllRanges();
      prompt.setRangeText(gap + quote + '\n\n', draft.length, draft.length, 'end');
      prompt.focus({preventScroll:true});
      prompt.dispatchEvent(new Event('input', {bubbles:true}));
      prompt.scrollTop = prompt.scrollHeight;
      prompt.scrollIntoView({block:'nearest'});
      return true;
    }
  };

  document.addEventListener('selectionchange', () => {
    if (!window.codexSelection.prepare() && pendingQuote) {
      clearTimeout(expiry);
      expiry = setTimeout(resetQuote, 1500);
    }
  });
  document.addEventListener('pointerdown', resetQuote, true);
  document.addEventListener('pagehide', resetQuote);

  // WebKit doesn't show its edit menu for a range set by JavaScript. Keep
  // the text in the page and send UIKit only the selection ID and location.
  let firstTap, contact, menuTimer;
  const tapInterval = 320;
  const words = new Intl.Segmenter('zh', {granularity:'word'});
  function cancelTaps() {
    firstTap = contact = null;
    clearTimeout(menuTimer);
  }
  function textRange(x, y, block, paragraph) {
    const caret = document.caretPositionFromPoint?.(x, y);
    const point = caret || document.caretRangeFromPoint?.(x, y);
    const node = point?.offsetNode ?? point?.startContainer;
    const offset = point?.offset ?? point?.startOffset;
    if (node?.nodeType !== Node.TEXT_NODE || !block.contains(node)) return;
    // Carets mark boundaries. A tap on the right half of a character puts
    // the caret after it, including at the very end of a word.
    const range = document.createRange();
    const text = node.data;
    let index;
    for (const i of [offset, offset - 1]) {
      if (i < 0 || i >= text.length) continue;
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const box = range.getBoundingClientRect();
      if (box.left <= x && x <= box.right && box.top - 4 <= y && y <= box.bottom + 4) {
        index = i;
        break;
      }
    }
    if (index === undefined) return;
    if (paragraph) {
      if (block.matches('.user-message')) {
        const previous = text.lastIndexOf('\n\n', index);
        const end = text.indexOf('\n\n', index);
        range.setStart(node, previous < 0 ? 0 : previous + 2);
        range.setEnd(node, end < 0 ? text.length : end);
      } else {
        range.selectNodeContents(block);
      }
    } else {
      const part = words.segment(text).containing(index);
      if (!part?.segment.trim()) return;
      range.setStart(node, part.index);
      range.setEnd(node, part.index + part.segment.length);
    }
    return range;
  }

  document.addEventListener('touchstart', event => {
    const target = event.target;
    const block = target.closest?.('p,li,pre,h1,h2,h3,h4,h5,h6,td,th,blockquote,.message-text,.user-message');
    if (event.touches.length !== 1 || !block?.closest('#conversation .message-text, #conversation .user-message') ||
        target.closest('a,button,img,video,audio,input,textarea,select,[contenteditable],.question-card,[role="button"]')) {
      cancelTaps();
      return;
    }
    const {clientX:x, clientY:y} = event.touches[0];
    contact = {block,x,y,start:performance.now()};
  }, {passive:true});
  document.addEventListener('touchmove', event => {
    if (!contact) return;
    const p = event.touches[0];
    if (!p || Math.hypot(p.clientX-contact.x,p.clientY-contact.y) > 10) cancelTaps();
  }, {passive:true});
  document.addEventListener('touchcancel', cancelTaps, {passive:true});
  document.addEventListener('touchend', event => {
    if (!contact) return;
    const tap = contact;
    contact = null;
    const {x,y,block} = tap;
    const now = performance.now();
    if (event.touches.length || now-tap.start > 260 || !block.isConnected) return cancelTaps();
    if (!firstTap || firstTap.block !== block || now-firstTap.time > tapInterval ||
        Math.hypot(firstTap.x-x, firstTap.y-y) > 24) {
      clearTimeout(menuTimer);
      firstTap = {block,x,y,time:now,count:1};
      menuTimer = setTimeout(cancelTaps, tapInterval);
      return;
    }
    const paragraph = firstTap.count === 2;
    const range = textRange(x,y,block,paragraph);
    if (!range || range.collapsed) return cancelTaps();
    if (event.cancelable) event.preventDefault();
    clearTimeout(menuTimer);
    firstTap = paragraph ? null : {block,x,y,time:now,count:2};
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const id = window.codexSelection.prepare();
    if (!id) return cancelTaps();
    // Keep the word highlighted while waiting for a possible third tap.
    menuTimer = setTimeout(() => {
      firstTap = null;
      if (pendingQuote?.id !== id || !block.isConnected || selection.isCollapsed) return;
      send({kind:'selectionMenu', id, x, y});
    }, paragraph ? 0 : tapInterval);
  }, {passive:false});
  document.addEventListener('scroll', cancelTaps, {passive:true,capture:true});
  window.addEventListener('pagehide', cancelTaps);

  // The app's opt-in switch and iOS permission both gate actual delivery.
  // Forward only completion IDs, never titles, message bodies or URLs.
  if (Object.getOwnPropertyDescriptor(window, 'Notification')?.configurable !== false) {
    Object.defineProperty(window, 'Notification', {value: class {
      static get permission() { return window.codexMobileAlerts ? 'granted' : 'denied' }
      static async requestPermission() { return this.permission }
      constructor(_, options) {
        if (window.codexMobileAlerts && /^codex-turn-[\w-]{1,96}$/.test(options?.tag)) {
          const event = {kind:'completion', tag:options.tag};
          if (/^[\w-]{1,128}$/.test(options.data?.threadId || '')) event.threadId = options.data.threadId;
          if (['completed','failed','interrupted'].includes(options.data?.status)) event.status = options.data.status;
          send(event);
        }
      }
    }});
  }
  const routes = ['/api/files/download', '/api/images/local'];
  window.addEventListener('click', event => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const link = event.target.closest('[data-image-src],a[data-file-reference],a[download],a[data-file-preview],a[href]');
    if (!link) return;
    const info = link.dataset;
    const src = link.hasAttribute('data-image-src') && (info.imageSrc || link.querySelector('img')?.getAttribute('src'));
    if (src && location.pathname === '/' && src.length <= 34952536 + 64 &&
        /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|heic|heif);base64,/i.test(src)) {
      const base64 = src.slice(src.indexOf(',') + 1);
      if (!base64 || base64.length > 34952536) return;
      send({kind:'inlineImage', base64});
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const href = info.imageSrc || info.filePreview || link.getAttribute('href');
    if (!href || !URL.canParse(href, location.href)) return;
    const url = new URL(href, location.href);
    if (url.origin !== location.origin) return;
    if (!routes.includes(url.pathname)) {
      if (!info.fileReference || !href.startsWith('#file-reference')) return;
      url.pathname = routes[0];
      url.hash = '';
      url.search = new URLSearchParams({path:info.fileReference});
      const cwd = window.__codexWebuiDebug?.state?.active?.cwd;
      if (cwd) url.searchParams.set('cwd', cwd);
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    send({kind:'file', url:url.href, start:Number(info.fileLineStart)||0, end:Number(info.fileLineEnd)||0});
  }, true);

  // Settings use history.pushState instead of a top-level navigation.
  const push = history.pushState.bind(history);
  history.pushState = function (state, title, address) {
    if (state?.codexWebuiSettings && location.pathname === '/') {
      const url = new URL(address, location.href);
      if (url.origin === location.origin && url.pathname.startsWith('/settings/')) {
        send({kind:'page', url:url.href});
        // openSettings() continues painting the dialog after pushState.
        queueMicrotask(() => document.querySelector('#closeSettingsNav')?.click());
        return;
      }
    }
    return push(state, title, address);
  };
  const replace = history.replaceState.bind(history);
  history.replaceState = function (state, title, address) {
    if (location.pathname.startsWith('/settings') && address === '/') {
      send({kind:'home'});
      return;
    }
    return replace(state, title, address);
  };
  document.addEventListener('DOMContentLoaded', () => {
    const viewport = document.querySelector('meta[name="viewport"]');
    if (viewport) viewport.content = 'width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover';
    const style = document.createElement('style');
    style.textContent = `
      :root { --mobile-blue:#095adf; accent-color:var(--mobile-blue) }
      @media (prefers-color-scheme:dark) { :root { --mobile-blue:#5cb0ff } }
      html,body { overscroll-behavior:none; touch-action:pan-x pan-y }
      input,textarea,#prompt { font-size:16px!important; caret-color:var(--mobile-blue) }
      .composer:focus-within { border-color:var(--mobile-blue); box-shadow:0 0 0 2px #2783ff28 }
      .send-button:not(:disabled):not([data-submit-mode=stop]) { background:#095adf; color:white }
      @media(max-height:420px) {
        .composer-dock { padding-block:4px }
        .composer textarea#prompt { min-height:38px; max-height:clamp(44px,25dvh,104px); padding-block:6px }
      }
    `;
    document.head.appendChild(style);
    const keepPromptVisible = () => {
      if (document.activeElement?.id === 'prompt') {
        requestAnimationFrame(() => document.activeElement?.scrollIntoView({block:'nearest'}));
      }
    };
    window.addEventListener('resize', keepPromptVisible);
    window.visualViewport?.addEventListener('resize', keepPromptVisible);
  });
})();
