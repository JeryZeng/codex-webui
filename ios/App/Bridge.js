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
    reset: resetQuote,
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
