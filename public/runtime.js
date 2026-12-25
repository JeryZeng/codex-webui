import { manageRemotes } from './remote-settings.js';
import { codexIcon } from './codex-icons.js';
// Runtime selection belongs to this document. Changing it in another tab must
// never redirect a running session's requests or draft writes.
const meta = globalThis.document?.querySelector('meta[name="webui-config"]');
const config = meta && JSON.parse(decodeURIComponent(meta.content));
export const runtime = config?.runtime;
export const windows = runtime === 'windows';
export const isolated = !!runtime && runtime !== 'wsl';
let remotes = config?.remotes || [];
const remote = id => remotes.flatMap(server=>server.environments).find(env=>env.id===id);
export function chatEnvironments() {
  const groups = [{id:'wsl',label:'WSL'}];
  if (config?.hasWindows) groups.push({id:'windows',label:'Windows'});
  for (const server of remotes) for (const env of server.environments) {
    const parts = new Set([server.name, env.name, env.docker ? 'Docker' : 'SSH']);
    groups.push({id:env.id,label:[...parts].join(' · ')});
  }
  return groups;
}
const available = id => id === 'wsl' || (id === 'windows' && config.hasWindows !== false) || !!remote(id);
const selectionKey = 'thread:@runtime';
const nativeStore = () => window.webkit?.messageHandlers?.codexDrafts;

export function endpoint(path) {
  if (!isolated) return path;
  const url = new URL(path, location.href);
  if (url.host !== location.host) return path;
  url.searchParams.set('runtime', runtime);
  // Native HTML previews keep only path and cwd for relative resources.
  if (!windows && url.pathname === '/api/files/download' && /\.html?$/i.test(url.searchParams.get('path'))) {
    const cwd = url.searchParams.get('cwd') || '';
    if (!cwd.startsWith('webui:' + runtime + ':')) url.searchParams.set('cwd','webui:' + runtime + ':' + cwd);
  }
  return url.pathname + url.search;
}

export function scopedKey(key) {
  return isolated ? runtime + ':' + key : key;
}

export const preferences = {
  getItem: key => localStorage.getItem(scopedKey(key)),
  setItem: (key,value) => localStorage.setItem(scopedKey(key),value),
  removeItem: key => localStorage.removeItem(scopedKey(key)),
};

export const pushThread = id => isolated && id ? (windows ? 'win' : runtime) + '_' + id : id;
export function pushRoute(id) {
  const prefix = id.match(/^(win|r[0-9a-f]{20})_/);
  if (!prefix) return {target:'wsl',id};
  const target = prefix[1] === 'win' ? 'windows' : prefix[1];
  return available(target) ? {target,id:id.slice(prefix[0].length)} : null;
}

let switching = false, beforeSwitch;
export async function switchRuntime(next, threadId, title) {
  if (!runtime || !available(next) || next === runtime || switching) return;
  switching = true;
  localStorage.setItem(selectionKey, next);
  const opening = {target:next, recentThread:threadId, title:title || chatEnvironments().find(env=>env.id===next)?.label};
  const ready = beforeSwitch?.(opening);
  try { await nativeStore()?.postMessage({key:selectionKey, value:next}); } catch {}
  await ready;
  // A same-page reload stays in the existing root WKWebView. The new page
  // starts with fresh sockets, approval state, queue and pending RPC IDs.
  window.webkit?.messageHandlers?.mobile?.postMessage({kind:'offline'});
  history.replaceState(threadId ? opening : null, '', location.pathname + '?runtime=' + next);
  location.reload();
}

export async function restoreRuntime() {
  if (new URLSearchParams(location.search).has('runtime')) return false;
  let next = localStorage.getItem(selectionKey);
  try { next = await nativeStore()?.postMessage({key:selectionKey}) || next; } catch {}
  if (!available(next) || next === runtime || switching) return switching;
  await switchRuntime(next);
  return true;
}

export function installRuntimeMenu(button, menu, onSwitch) {
  beforeSwitch = onSwitch;
  if (!runtime) return;
  const badge = document.createElement('small');
  button.querySelector('strong').after(badge);
  button.setAttribute('aria-controls', menu.id);
  button.setAttribute('aria-expanded', 'false');
  button.onclick = () => menu.togglePopover();
  menu.addEventListener('toggle', () => button.setAttribute('aria-expanded', String(menu.matches(':popover-open'))));
  if (config.hasWindows === false) menu.querySelector('[data-runtime="windows"]')?.remove();
  const dynamic = document.createElement('div');
  const manage = document.createElement('button');
  manage.id = 'manageRemotes';
  manage.type = 'button';
  manage.innerHTML = codexIcon('wrench') + '管理远程服务器';
  menu.append(dynamic,manage);
  function render(servers) {
    remotes = servers;
    window.dispatchEvent(new Event('webui-environments'));
    if (!available(runtime)) { void switchRuntime('wsl'); return; }
    const current = remote(runtime);
    badge.textContent = current?.name || (windows ? 'Win' : 'WSL');
    if (config.hasWindows === false && !remotes.length) badge.remove();
    else if (!badge.isConnected) button.querySelector('strong').after(badge);
    button.setAttribute('aria-label', 'Codex · ' + (current?.name || (windows ? 'Windows' : 'WSL')));
    dynamic.replaceChildren();
    for (const server of remotes) {
      if (!server.environments.length) continue;
      const label = document.createElement('strong');
      label.textContent = server.name;
      dynamic.append(label);
      for (const env of server.environments) {
        const option = document.createElement('button');
        option.type = 'button';
        option.dataset.runtime = env.id;
        const name = document.createElement('span');
        name.textContent = env.name;
        const type = document.createElement('small');
        type.textContent = env.docker || env.container ? 'Docker' : 'SSH';
        option.append(type,name);
        dynamic.append(option);
      }
    }
    for (const option of menu.querySelectorAll('[data-runtime]')) {
      const next = option.dataset.runtime;
      option.setAttribute('aria-pressed', String(next === runtime));
      option.onclick = () => {
        menu.hidePopover();
        if (config.remoteError && next === runtime) location.reload();
        else void switchRuntime(next);
      };
    }
  }
  render(remotes);
  manage.onclick = () => {
    menu.hidePopover();
    manageRemotes(render, switchRuntime);
  };
}
