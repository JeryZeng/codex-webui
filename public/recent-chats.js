import { listInterval } from './polling.js';
import { listPoller } from './list-revisions.js';
import { chatEnvironments, runtime, switchRuntime } from './runtime.js';
import { codexIcon } from './codex-icons.js';

const here = runtime || 'wsl';
const stamp = thread => Number(thread.recencyAt ?? thread.updatedAt) || 0;
const active = thread => (thread.sidebarStatus ?? thread.status)?.type === 'active';
const byRecency = (a,b) => stamp(b) - stamp(a);
const summary = thread => ({
  id:thread.id, name:(thread.name || thread.preview || '').slice(0,240),
  cwd:thread.cwd, recencyAt:stamp(thread), status:thread.sidebarStatus ?? thread.status,
});
const cacheKey = id => 'webui-recent:' + id;
function cached(id) {
  try { return JSON.parse(sessionStorage.getItem(cacheKey(id))) || []; }
  catch { return []; }
}

// A request always names its own environment. The active page's endpoint()
// helper would redirect all of these reads to the currently selected host.
async function read(id, method, params, signal, listRevision) {
  const response = await fetch('/api/rpc?runtime=' + encodeURIComponent(id), {
    method:'POST', headers:{'content-type':'application/json'}, cache:'no-store', signal,
    body:JSON.stringify({id:1, method, params, listRevision}),
  });
  if (!response.ok) throw new Error('Unavailable');
  const reply = await response.json();
  if (!Array.isArray(reply.result?.data) && !(listRevision && reply.result?.listBase === listRevision && reply.result.data === null)) throw new Error(reply.error || 'Unavailable');
  return reply.result;
}
const pageParams = {limit:50,sortKey:'recency_at',sortDirection:'desc',useStateDbOnly:true};
async function recentPage(group, signal) {
  if (!group.legacy) {
    try {
      group.poll ??= listPoller();
      return await group.poll(revision => read(group.id,'host/threads/recent',{},signal,revision));
    }
    catch (error) {
      // Keep using a running SSH agent from before the recent-chats RPC.
      if (!/not available to browser clients/.test(error.message)) throw error;
      group.legacy = true;
    }
  }
  const page = await read(group.id,'thread/list',pageParams,signal);
  let cursor = page.nextCursor;
  while (cursor) {
    const more = await read(group.id,'thread/list',{...pageParams,cursor},signal);
    page.data.push(...more.data.filter(active));
    if (more.nextCursor === cursor) break;
    cursor = more.nextCursor;
  }
  return page;
}

function recentRows(threads, additional, selected) {
  const unique = new Map();
  for (const thread of threads) if (!unique.has(thread.id)) unique.set(thread.id, thread);
  const sorted = [...unique.values()].sort(byRecency);
  let remaining = additional;
  const rows = sorted.filter((item,i) => i < 5 || active(item) || item.id === selected || remaining-- > 0);
  return {rows, count:sorted.filter(active).length, more:rows.length < sorted.length};
}

export function installRecentChats({state, t, titleOf, formatAge, openThread, showProject}) {
  const list = document.querySelector('#recentThreads');
  const tabs = ['#projectsTab','#recentTab'].map(selector => document.querySelector(selector));
  const search = document.querySelector('#threadSearch');
  const scroll = list.parentElement;
  const groups = new Map();
  // The tab is a local sidebar preference shared by all runtimes. The
  // native store survives a new loopback port after the SSH tunnel reopens.
  const tabKey = 'webui-chat-tab', nativeKey = 'thread:@chat-tab';
  const native = window.webkit?.messageHandlers?.codexDrafts;
  let chosen = false;
  let visible = false, timer, pressed = false, pending = false, release, previous = '';
  let searchTimer, searchRequest, navigation = 0;
  let projectScroll = 0, recentScroll = 0;
  function syncGroups() {
    const environments = chatEnvironments();
    for (const id of groups.keys()) if (!environments.some(env => env.id === id)) {
      groups.delete(id);
      sessionStorage.removeItem(cacheKey(id));
    }
    for (const env of environments) {
      const group = groups.get(env.id) || {first:cached(env.id), older:[], additional:0};
      groups.set(env.id,Object.assign(group,env));
    }
  }
  async function refresh(group) {
    if (group.loading) return;
    group.loading = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const page = await recentPage(group,controller.signal);
      if (groups.get(group.id) !== group) return;
      group.first = page.data.map(summary);
      if (!group.older.length) group.cursor = page.nextCursor;
      try { sessionStorage.setItem(cacheKey(group.id),JSON.stringify(group.first)); } catch {}
      group.offline = false;
    } catch { group.offline = true; }
    finally {
      clearTimeout(timeout);
      group.loading = false;
      render();
    }
  }
  async function showMore(group) {
    if (group.paging) return;
    group.paging = true;
    const target = model(group,'').rows.length + 10;
    const available = new Set([...group.first,...group.older].map(item => item.id));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),15000);
    try {
      while (group.cursor && available.size < target) {
        const cursor = group.cursor;
        const page = await read(group.id,'thread/list',{...pageParams,cursor},controller.signal);
        group.cursor = cursor === page.nextCursor ? null : page.nextCursor;
        // Activity on old pages is supplied by the refreshed first page.
        for (const item of page.data) {
          available.add(item.id);
          group.older.push({...summary(item),status:undefined});
        }
      }
      group.additional += 10;
    } catch { group.offline = true; }
    finally { clearTimeout(timeout); group.paging = false; render(); }
  }
  function searchChanged() {
    clearTimeout(searchTimer);
    searchRequest?.abort();
    const query = search.value.trim();
    for (const group of groups.values()) group.results = [];
    render();
    if (!visible || !query) return;
    // Search the title index as well as already loaded rows. Never switch
    // the document's runtime just to search another environment.
    searchTimer = setTimeout(() => {
      const request = searchRequest = new AbortController();
      for (const group of groups.values()) {
        if (group.offline) continue;
        read(group.id,'thread/list',{...pageParams,searchTerm:query},request.signal).then(page => {
          if (request.signal.aborted) return;
          group.results = page.data.map(summary);
          render();
        }).catch(() => {});
      }
    },300);
  }
  function poll(periodic = false) {
    clearTimeout(timer);
    if (!visible || document.hidden) return;
    syncGroups();
    const now = performance.now();
    for (const group of groups.values()) {
      if (periodic === true && now < group.nextPoll) continue;
      group.nextPoll = now + listInterval(group.id,true,false);
      void refresh(group);
    }
    render();
    timer = setTimeout(() => poll(true),6000);
  }
  function model(group, query) {
    const current = group.id === here;
    const selected = current ? state.active?.id : null;
    const local = current && state.active ? [summary(state.active)] : [];
    const items = [...group.first,...group.older,...local];
    const time = items.reduce((n,item) => Math.max(n,stamp(item)),0);
    if (query && group.results) items.push(...group.results);
    const matches = !query || group.label.toLowerCase().includes(query) ? items :
      items.filter(item => [titleOf(item),item.cwd].some(value => value?.toLowerCase().includes(query)));
    const {rows,count,more} = recentRows(matches,query ? Infinity : group.additional,selected);
    return {id:group.id,label:group.label,time,rows,count,selected,
      collapsed:!query && group.collapsed, more:!query && (more || !!group.cursor),
      offline:group.offline, loading:group.loading && !items.length};
  }
  function button(className, key, text, action) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.dataset.key = key;
    el.textContent = text;
    el.onclick = action;
    return el;
  }
  async function select(group, thread) {
    const ticket = ++navigation;
    if (group.id === here) return openThread(thread.id);
    if (group.offline) {
      const row = list.querySelector('[data-key="'+CSS.escape(group.id+':'+thread.id)+'"]');
      row?.setAttribute('aria-busy','true');
      await refresh(group);
      row?.removeAttribute('aria-busy');
      if (group.offline || group.loading) return;
    }
    if (!visible || navigation !== ticket || groups.get(group.id) !== group) return;
    await switchRuntime(group.id,thread.id,titleOf(thread));
  }
  function section(view) {
    const group = groups.get(view.id);
    const root = document.createElement('section');
    root.className = 'recent-group';
    root.dataset.runtimeId = group.id;
    const heading = button('sidebar-project-row recent-heading',group.id,'',() => {
      group.collapsed = !view.collapsed;
      render();
    });
    heading.setAttribute('aria-expanded',String(!view.collapsed));
    heading.innerHTML = codexIcon('chevronRight','sidebar-project-chevron') + '<span data-i18n-ignore></span><small></small>';
    heading.querySelector('[data-i18n-ignore]').textContent = group.label;
    heading.title = group.label;
    heading.querySelector('small').textContent = view.offline ? t('Offline') :
      view.count ? t('{count} active',{count:view.count}) : '';
    root.append(heading);
    if (view.collapsed) return root;
    for (const thread of view.rows) {
      const row = button('thread-item recent-thread',group.id+':'+thread.id,'',() => select(group,thread));
      row.dataset.id = thread.id;
      row.title = [titleOf(thread),thread.cwd].filter(Boolean).join(' — ');
      if (thread.id === view.selected) {
        row.classList.add('active');
        row.setAttribute('aria-current','true');
      }
      if (active(thread) && !view.offline) {
        const waiting = thread.status?.activeFlags?.some(flag => ['waitingOnApproval','waitingOnUserInput'].includes(flag));
        const icon = document.createElement('span');
        icon.className = waiting ? 'recent-waiting' : 'turn-working-spinner thread-working-spinner';
        if (waiting) icon.textContent = '!';
        row.setAttribute('aria-description',t(waiting ? 'Waiting for input' : 'Working'));
        row.append(icon);
      }
      const name = document.createElement('span'), time = document.createElement('time');
      name.className = 'thread-name';
      name.textContent = titleOf(thread);
      time.textContent = stamp(thread) ? formatAge(stamp(thread)) : '';
      row.append(name,time);
      root.append(row);
    }
    if (view.offline) root.append(button('recent-more',group.id+':retry',t('Retry'),() => refresh(group)));
    else if (view.more) root.append(button('recent-more',group.id+':more',t('Show more'),() => showMore(group)));
    else if (!view.rows.length) {
      const empty = document.createElement('div');
      empty.className = 'recent-empty';
      empty.textContent = t(view.loading ? 'Loading chats…' : 'No chats');
      root.append(empty);
    }
    return root;
  }
  function render() {
    if (!visible) return;
    if (pressed) { pending = true; return; }
    const query = search.value.trim().toLowerCase();
    const views = [...groups.values()].map(group => model(group,query))
      .filter(v => !query || v.rows.length || v.loading).sort((a,b) => b.time-a.time);
    const signature = JSON.stringify(views);
    if (signature === previous) return;
    previous = signature;
    const focused = list.contains(document.activeElement) && document.activeElement.dataset.key;
    list.replaceChildren(...views.map(section));
    if (!views.length) list.textContent = t('No matching tasks');
    if (focused) list.querySelector('[data-key="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
  }
  // Do not reorder environment groups under a finger between press and click.
  function finish() {
    pressed = false;
    if (pending) { pending = false; render(); }
  }
  list.addEventListener('pointerdown',() => { clearTimeout(release); pressed = true; });
  list.addEventListener('click',finish);
  window.addEventListener('pointerup',() => { if (pressed) release = setTimeout(finish,450); },true);
  window.addEventListener('pointercancel',finish,true);
  window.addEventListener('blur',finish);
  function selectTab(recent) {
    if (visible === recent) return;
    if (visible) recentScroll = scroll.scrollTop;
    else projectScroll = scroll.scrollTop;
    visible = recent;
    navigation++;
    for (const [i,tab] of tabs.entries()) {
      tab.setAttribute('aria-selected',String(i === Number(recent)));
      tab.tabIndex = i === Number(recent) ? 0 : -1;
    }
    for (const selector of ['#newTask','#projectButton','#threadList']) document.querySelector(selector).hidden = recent;
    list.hidden = !recent;
    if (recent) poll();
    else { clearTimeout(timer); showProject(); }
    scroll.scrollTop = recent ? recentScroll : projectScroll;
    if (!recent) document.querySelector('#threadList .thread-item.active')?.scrollIntoView({block:'nearest'});
  }
  tabs.forEach((tab,i) => {
    tab.onclick = () => {
      chosen = true;
      const value = i ? 'recent' : 'projects';
      try { localStorage.setItem(tabKey,value); } catch {}
      try { native?.postMessage({key:nativeKey,value}).catch(()=>{}); } catch {}
      selectTab(!!i);
    };
    tab.onkeydown = event => {
      if (!['Home','End','ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1-i;
      tabs[next].click();
      tabs[next].focus();
    };
  });
  document.addEventListener('visibilitychange',poll);
  search.addEventListener('input',searchChanged);
  window.addEventListener('webui-environments',poll);
  let saved;
  try {
    saved = localStorage.getItem(tabKey);
    if (!saved && sessionStorage.getItem(tabKey) === 'recent') {
      saved = 'recent';
      localStorage.setItem(tabKey,saved);
    }
  } catch {}
  selectTab(saved === 'recent');
  if (native) void (async () => {
    try {
      const value = await native.postMessage({key:nativeKey});
      if (chosen || (value !== 'recent' && value !== 'projects')) return;
      selectTab(value === 'recent');
      localStorage.setItem(tabKey,value);
    } catch { /* Keep the WebView selection. */ }
  })();
  function activity(id, changes) {
    const group=groups.get(here);
    if(!visible || !group || document.hidden)return;
    const row=group.first.find(t=>t.id===id) || group.older.find(t=>t.id===id);
    if(row)Object.assign(row,changes);
    else {
      const thread=state.threads.find(t=>t.id===id);
      if(!thread)return;
      group.first.push({...summary(thread),...changes});
    }
    render();
  }
  return {render,activity};
}
