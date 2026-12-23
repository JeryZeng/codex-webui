// WKWebView uses an ephemeral store and a new loopback port for each tunnel.
// The app scopes the native store to the authenticated SSH destination.
export function composerDrafts(input, refresh, warn) {
  const native = window.webkit?.messageHandlers?.codexDrafts;
  const prefix = 'codex-webui-draft:';
  let key, generation = 0, warned = false;
  const edits = new Map();
  function storageError() {
    if (!warned) warn();
    warned = true;
  }
  function write(id, value) {
    if (!id) return;
    edits.set(id, (edits.get(id) || 0) + 1);
    try {
      if (native) native.postMessage({key:id, value}).catch(storageError);
      else if (value) localStorage.setItem(prefix + id, value);
      else localStorage.removeItem(prefix + id);
    } catch { storageError(); }
  }
  async function open(id) {
    key = id;
    const ticket = ++generation, version = edits.get(id);
    input.value = '';
    refresh();
    try {
      const value = native ? await native.postMessage({key:id}) : localStorage.getItem(prefix + id);
      if (ticket !== generation || version !== edits.get(id) || input.value) return;
      input.value = value || '';
    } catch { storageError(); }
    refresh();
  }
  function save() { write(key, input.value); }
  function submitting() {
    const draft = { key, value:input.value };
    save();
    draft.version = edits.get(key);
    return {
      created(id) {
        // The first successful thread/start gives a new chat its permanent ID.
        const unchanged = edits.get(draft.key) === draft.version;
        const value = unchanged ? draft.value : input.value;
        write(draft.key, '');
        key = draft.key = 'thread:' + id;
        write(key, value);
        draft.version = unchanged ? edits.get(key) : null;
      },
      accepted() {
        if (edits.get(draft.key) !== draft.version) return;
        write(draft.key, '');
        if (key === draft.key && input.value === draft.value) {
          input.value = '';
          refresh();
        }
      },
      restore() {
        if (key !== draft.key || input.value || edits.get(key) !== draft.version) return false;
        input.value = draft.value;
        refresh();
        return true;
      },
    };
  }
  return {open,save,submitting,remove:id=>write('thread:' + id, '')};
}
