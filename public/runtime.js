// Runtime selection belongs to this document. Changing it in another tab must
// never redirect a running session's requests or draft writes.
const meta = globalThis.document?.querySelector('meta[name="webui-config"]');
const config = meta && JSON.parse(decodeURIComponent(meta.content));
export const runtime = config?.runtime;
export const windows = runtime === 'windows';
const selectionKey = 'thread:@runtime';
const nativeStore = () => window.webkit?.messageHandlers?.codexDrafts;

export function endpoint(path) {
  if (!windows) return path;
  const url = new URL(path, location.href);
  if (url.host !== location.host) return path;
  url.searchParams.set('runtime', 'windows');
  return url.pathname + url.search;
}

export function scopedKey(key) {
  return windows ? 'windows:' + key : key;
}

export const preferences = {
  getItem: key => localStorage.getItem(scopedKey(key)),
  setItem: (key,value) => localStorage.setItem(scopedKey(key),value),
  removeItem: key => localStorage.removeItem(scopedKey(key)),
};

export const pushThread = id => windows && id ? 'win_' + id : id;

let switching = false;
export async function switchRuntime(next) {
  if (!runtime || next === runtime || switching) return;
  switching = true;
  localStorage.setItem(selectionKey, next);
  try { await nativeStore()?.postMessage({key:selectionKey, value:next}); } catch {}
  // A same-page reload stays in the existing root WKWebView. The new page
  // starts with fresh sockets, approval state, queue and pending RPC IDs.
  window.webkit?.messageHandlers?.mobile?.postMessage({kind:'offline'});
  history.replaceState(null, '', location.pathname + '?runtime=' + next);
  location.reload();
}

export async function restoreRuntime() {
  if (new URLSearchParams(location.search).has('runtime')) return false;
  let next = localStorage.getItem(selectionKey);
  try { next = await nativeStore()?.postMessage({key:selectionKey}) || next; } catch {}
  if (next !== 'windows' || switching) return switching;
  await switchRuntime(next);
  return true;
}

export function installRuntimeMenu(button, menu) {
  if (!runtime) return;
  const badge = document.createElement('small');
  badge.textContent = windows ? 'Win' : 'WSL';
  button.querySelector('strong').after(badge);
  button.setAttribute('aria-label', 'Codex · ' + (windows ? 'Windows' : 'WSL'));
  button.setAttribute('aria-controls', menu.id);
  button.setAttribute('aria-expanded', 'false');
  button.onclick = () => menu.togglePopover();
  menu.addEventListener('toggle', () => button.setAttribute('aria-expanded', String(menu.matches(':popover-open'))));
  for (const option of menu.querySelectorAll('[data-runtime]')) {
    const next = option.dataset.runtime;
    option.setAttribute('aria-pressed', String(next === runtime));
    option.onclick = () => {
      menu.hidePopover();
      void switchRuntime(next);
    };
  }
}
