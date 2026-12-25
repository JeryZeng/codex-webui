// The gateway sends one environment snapshot on every bridge connection.
// Switching chats is a synchronous lookup, even when the SSH agent is slow.
export function sharedModels({fetch, current, changed, warn}) {
  let snapshot, saving;
  const pending = [];

  function selected(threadId = current()) {
    for (let i = pending.length - 1; i >= 0; i--) {
      const change = pending[i];
      if (threadId ? change.threadId === threadId : !change.initial) return change.value;
    }
    if (!snapshot) return null;
    return threadId ? (Object.hasOwn(snapshot.threads,threadId) ? snapshot.threads[threadId] : null) : snapshot.latest;
  }
  function remembered(model) {
    const entry = pending.findLast(change => !change.initial && change.value.model === model);
    if (entry) return entry.value;
    return snapshot && Object.hasOwn(snapshot.models, model) ? snapshot.models[model] : null;
  }
  function receive(message) {
    if (message.error) return warn();
    const before = selected(), first = !snapshot;
    if (message.snapshot) {
      if (snapshot && snapshot.revision > message.snapshot.revision) return;
      snapshot = message.snapshot;
    } else {
      const {revision, threadId, initial, value} = message;
      if (!snapshot || revision > snapshot.revision + 1) return void refresh();
      if (revision <= snapshot.revision) return;
      if (threadId) snapshot.threads[threadId] = value;
      if (!initial) {
        snapshot.latest = value;
        snapshot.models[value.model] = value;
      }
      snapshot.revision = revision;
    }
    if (first || JSON.stringify(before) !== JSON.stringify(selected())) changed();
  }
  async function refresh() {
    try {
      const response = await fetch('/api/model-preferences',{cache:'no-store'});
      if (!response.ok) throw new Error();
      receive({snapshot:await response.json()});
    } catch { warn(); }
  }
  // Preserve rapid model -> effort -> Fast taps in order. Replies and live
  // updates cannot overwrite a newer unsaved selection, even after navigation.
  async function drain() {
    while (pending.length) {
      const {threadId, value, initial} = pending[0];
      try {
        const response = await fetch('/api/model-preferences', {
          method:'PUT', headers:{'content-type':'application/json'}, keepalive:true,
          body:JSON.stringify({threadId, ...value, initial}),
        });
        if (!response.ok) throw new Error();
        receive({snapshot:await response.json()});
      } catch { warn(); }
      const before = selected();
      pending.shift();
      if (JSON.stringify(before) !== JSON.stringify(selected())) changed();
    }
    saving = null;
  }
  function save(threadId, value, initial = false) {
    if (!snapshot || !value.model || (initial && selected(threadId))) return;
    pending.push({threadId:threadId || null, value, initial});
    saving ??= drain();
  }
  return {receive, selected, remembered, save, flush:()=>saving, get enabled() { return !!snapshot; },
    resume() { if (snapshot) void refresh(); }};
}
