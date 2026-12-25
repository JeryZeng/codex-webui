import { scopedKey, isolated, runtime } from './runtime.js';
// Images can exceed localStorage quotas. Keep them separate from text so an
// edit to a caption doesn't rewrite megabytes to the device on every keypress.
let database;
// Record the current selection synchronously. If navigation aborts a pending
// IndexedDB update, never restore a photo the user has already removed.
const photoIds = new WeakMap();
function photoId(part) {
  if (!photoIds.has(part)) photoIds.set(part, crypto.getRandomValues(new Uint32Array(4)).join('-'));
  return photoIds.get(part);
}
async function browserImages(key, parts) {
  const selectionKey = 'codex-webui-images:' + key;
  const value = parts?.map(part=>({id:photoId(part),part}));
  if (value?.length) localStorage.setItem(selectionKey,JSON.stringify(value.map(entry=>entry.id)));
  else if (value) localStorage.removeItem(selectionKey);
  database ??= new Promise((resolve,reject) => {
    const request = indexedDB.open('codex-webui-drafts',1);
    request.onupgradeneeded = () => request.result.createObjectStore('images');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const db = await database;
  const result = await new Promise((resolve,reject) => {
    const transaction = db.transaction('images',value === undefined ? 'readonly' : 'readwrite');
    const store = transaction.objectStore('images');
    const request = value === undefined ? store.get(key) : value.length ? store.put(value,key) : store.delete(key);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
  if (value) return;
  const selected = new Set(JSON.parse(localStorage.getItem(selectionKey) || '[]'));
  return (result || []).filter(entry=>selected.has(entry.id)).map(({id,part})=>{
    photoIds.set(part,id);
    return part;
  });
}

// WKWebView uses an ephemeral store and a new loopback port for each tunnel.
// The app scopes the native store to the authenticated SSH destination.
export function composerDrafts(input, refresh, warn, images = []) {
  const store = window.webkit?.messageHandlers?.codexDrafts;
  const native = isolated && store ? {postMessage: ({key,...rest}) =>
    store.postMessage({key:key.replace(':', ':' + runtime + ':'), ...rest})} : store;
  const prefix = scopedKey('codex-webui-draft:'), marker = '\u001ecodex-images:';
  let key, generation = 0, warned = false, savedImages = [];
  const edits = new Map();
  const writes = new Set();
  function track(write) {
    const pending = write.catch(storageError).finally(() => writes.delete(pending));
    writes.add(pending);
  }
  function storageError() {
    if (!warned) warn();
    warned = true;
  }
  async function photos(id, parts) {
    if (!native) return browserImages(scopedKey(id),parts);
    const key = 'thread:@images:' + id;
    if (parts === undefined) return JSON.parse(await native.postMessage({key}) || '[]');
    await native.postMessage({key,value:parts.length ? JSON.stringify(parts) : ''});
  }
  function write(id, text, parts, force=false) {
    if (!id) return;
    edits.set(id, (edits.get(id) || 0) + 1);
    const value = parts.length || text.startsWith(marker) ? marker + text : text;
    try {
      if (force || id !== key || parts.length !== savedImages.length || parts.some((p,i)=>p !== savedImages[i])) {
        track(photos(id,parts));
        if (id === key) savedImages = parts.slice();
      }
      if (native) track(native.postMessage({key:id, value}));
      else if (value) localStorage.setItem(prefix + id, value);
      else localStorage.removeItem(prefix + id);
    } catch { storageError(); }
  }
  async function read(id) {
    const value = (native ? await native.postMessage({key:id}) : localStorage.getItem(prefix + id)) || '';
    if (!value.startsWith(marker)) return {text:value, images:[]};
    const parts = await photos(id).catch(storageError);
    return {text:value.slice(marker.length), images:Array.isArray(parts) ? parts : []};
  }
  let opening;
  function open(id) {
    opening = load(id);
    return opening;
  }
  async function load(id) {
    key = id;
    const ticket = ++generation, version = edits.get(id);
    input.value = '';
    images.length = 0;
    savedImages = [];
    refresh();
    try {
      const draft = await read(id);
      if (ticket !== generation || version !== edits.get(id) || input.value || images.length) return;
      input.value = draft.text;
      images.push(...draft.images);
      savedImages = draft.images;
    } catch { storageError(); }
    refresh();
  }
  async function append(content, id = key) {
    const merge = text => [text, content.text].filter(Boolean).join('\n\n');
    // A recall can finish after navigation. Save it in its original thread
    // without touching the new conversation's text, photos or selection.
    while (true) {
      if (id === key) {
        // A slow native draft read must finish before the merge.
        const pending = opening;
        await pending;
        if (id !== key || pending !== opening) continue;
        input.value = merge(input.value);
        images.push(...content.images);
        save();
        refresh();
        return;
      }
      const version = edits.get(id);
      const draft = await read(id);
      if (version !== edits.get(id) || id === key) continue;
      write(id, merge(draft.text), [...draft.images, ...content.images]);
      return;
    }
  }
  // Keep the persisted draft intact while editing an earlier turn.
  function preview(content) {
    generation++;
    key = null;
    savedImages = [];
    input.value = content.text;
    images.splice(0, images.length, ...content.images);
    refresh();
  }
  function save() { write(key,input.value,images.slice()); }
  function submitting() {
    const draft = { key, value:input.value, images:images.slice() };
    save();
    draft.version = edits.get(key);
    return {
      created(id) {
        // The first successful thread/start gives a new chat its permanent ID.
        const unchanged = edits.get(draft.key) === draft.version;
        write(draft.key, '', []);
        key = draft.key = 'thread:' + id;
        write(key, unchanged ? draft.value : input.value, unchanged ? draft.images : images.slice());
        draft.version = unchanged ? edits.get(key) : null;
      },
      accepted() {
        if (edits.get(draft.key) !== draft.version) return;
        write(draft.key, '', []);
        if (key === draft.key && input.value === draft.value) {
          input.value = '';
          images.length = 0;
          refresh();
        }
      },
      restore() {
        if (key !== draft.key || input.value || images.length || edits.get(key) !== draft.version) return false;
        input.value = draft.value;
        images.push(...draft.images);
        refresh();
        return true;
      },
    };
  }
  return {open,preview,save,append,submitting,flush:() => Promise.all(writes),remove:id=>write('thread:' + id, '', [], true)};
}
