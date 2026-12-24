import { codexIcon } from './codex-icons.js';
import { imageButton, userInputParts } from './user-attachments.js';

function queueAction(name, title) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'queue-action';
  button.title = title;
  button.setAttribute('aria-label', title);
  button.innerHTML = codexIcon(name);
  return button;
}

export function messageQueue(container, {rpc, t, toast, current, turn, sync, recover, focus, previewSteer}) {
  let generation = 0;
  const pending = new Set();
  const steering = new Set();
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
      container.replaceChildren(...data.filter(item=>!steering.has(item.id)).map(item => {
        const row = document.createElement('div');
        const label = document.createElement('span');
        const content = userInputParts(item.input);
        const count = content.images.length;
        if (count) row.append(imageButton(content.images[0], t('Image')));
        const countLabel = count === 1 ? t('Image') : t('{count} images', {count});
        label.textContent = count
          ? (content.text && count === 1 ? content.text : [countLabel,content.text].filter(Boolean).join(' · '))
          : content.text || item.input.map(part=>part.path || part.type).join(' ');
        label.title = label.textContent;
        label.dataset.i18nIgnore = '';
        const edit = queueAction('pencil', t('Edit queued message'));
        const send = queueAction('chevronsUp', t(turn() ? 'Steer now' : 'Send now'));
        edit.disabled = send.disabled = pending.has(item.id);
        async function act(editing) {
          if (pending.has(item.id) || current() !== threadId) return;
          pending.add(item.id);
          edit.disabled = send.disabled = true;
          let rollback;
          try {
            const params = {threadId, queuedSubmissionId:item.id};
            if (editing) {
              // WKWebView needs the focus call inside the original tap.
              focus();
              const {input} = await rpc('host/queue/recall', params);
              await recover(threadId, userInputParts(input));
            } else {
              const expectedTurnId = turn();
              if (expectedTurnId) {
                rollback = previewSteer(expectedTurnId, item);
                steering.add(item.id);
                row.remove();
                container.hidden = !container.childElementCount;
                await rpc('host/queue/steer', {...params,expectedTurnId});
              } else await rpc('thread/queue/start', params);
              if (current() === threadId) sync();
            }
          } catch (error) {
            rollback?.();
            if (error.code === 'queue_recovery_failed') await recover(threadId, content);
            toast(t(error.message), 5200);
          } finally {
            steering.delete(item.id);
            pending.delete(item.id);
            edit.disabled = send.disabled = false;
            if (current() === threadId) refresh();
          }
        }
        edit.onclick = () => act(true);
        send.onclick = () => act(false);
        row.append(label,edit,send);
        return row;
      }));
      container.hidden = !container.childElementCount;
    } catch { /* Older app servers may not expose a queue. Never auto-steer. */ }
  }
  return {clear,refresh};
}
