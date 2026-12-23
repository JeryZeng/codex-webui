export function messageQueue(container, {rpc, t, toast, current, turn, sync, recover}) {
  let generation = 0;
  const pending = new Set();
  function clear() {
    generation++;
    container.replaceChildren();
    container.hidden = true;
  }
  async function refresh() {
    const threadId = current();
    if (!threadId) return clear();
    const ticket = ++generation;
    try {
      const {data} = await rpc('thread/queue/list', {threadId, limit:100});
      if (ticket !== generation || current() !== threadId || !Array.isArray(data)) return;
      container.replaceChildren(...data.map(item => {
        const row = document.createElement('div');
        const label = document.createElement('span');
        label.textContent = item.input.map(part=>part.text || part.path || part.type).join(' ');
        label.title = label.textContent;
        label.dataset.i18nIgnore = '';
        const button = document.createElement('button');
        button.type = 'button';
        button.disabled = pending.has(item.id);
        button.textContent = t(turn() ? 'Steer now' : 'Send now');
        button.onclick = async () => {
          if (pending.has(item.id) || current() !== threadId) return;
          pending.add(item.id);
          button.disabled = true;
          try {
            const expectedTurnId = turn();
            const params = {threadId, queuedSubmissionId:item.id};
            if (expectedTurnId) await rpc('host/queue/steer', {...params,expectedTurnId});
            else await rpc('thread/queue/start', params);
            if (current() === threadId) sync();
          } catch (error) {
            if (error.code === 'queue_recovery_failed' && current() === threadId) recover(label.textContent);
            toast(t(error.message), 5200);
          } finally {
            pending.delete(item.id);
            button.disabled = false;
            if (current() === threadId) refresh();
          }
        };
        row.append(label,button);
        return row;
      }));
      container.hidden = !data.length;
    } catch { /* Older app servers may not expose a queue. Never auto-steer. */ }
  }
  return {clear,refresh};
}
