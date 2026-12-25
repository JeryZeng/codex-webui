import { automationLines, canPause, isAutomationId } from './automation-data.js';

function element(tag, label) {
  const node = document.createElement(tag);
  node.textContent = label;
  return node;
}

function confirmPause(task,t) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'automation-confirm';
    const cancel = element('button',t('Cancel'));
    const pause = element('button',t('Confirm pause'));
    dialog.append(element('h2',t('Pause scheduled task?')),element('strong',task.title),
      element('p',t('Future runs will be paused. A run already in progress can continue.')), cancel,pause);
    cancel.onclick = () => dialog.close();
    pause.onclick = event => { if (event.isTrusted) dialog.close('pause'); };
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue === 'pause'); };
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function automationCards(rpc,t,toast,onChange) {
  const visible = new Set();
  const records = new WeakMap();
  const pending = new Map();
  const pausing = new Set();
  function draw(card,task) {
    const id = card.dataset.automationId;
    const turnId = records.get(card)?.turnId;
    const button = element('button',t(task ? 'Pause task' : 'Refresh status'));
    button.type = 'button';
    if (task) {
      card.replaceChildren(...automationLines(task,t,true).map(line=>element('span',line)));
      if (!canPause(task) || !task.title) return;
    } else card.replaceChildren(...records.get(card).lines.map(line=>element('span',line)));
    button.onclick = async event => {
      if (!event.isTrusted || !visible.has(card) || pausing.has(id)) return;
      button.disabled = true;
      if (!task) return refresh(card);
      pausing.add(id);
      try {
        if (!await confirmPause(task,t) || !card.isConnected) return;
        const result = await rpc('host/automation/pause',{turnId,id,title:task.title,updatedAt:task.updated_at,confirmed:true});
        onChange?.();
        for (const other of visible) if (other.dataset.automationId === id) draw(other,result);
      } catch {
        toast(t('Could not verify the pause. Check the task status.'),5000);
        if (card.isConnected) setTimeout(()=>refresh(card),0);
      } finally {
        pausing.delete(id);
        button.disabled = false;
      }
    };
    card.append(button);
  }
  async function refresh(card) {
    const id = card.dataset.automationId, turnId = records.get(card)?.turnId;
    if (!turnId || document.hidden || !card.isConnected) return;
    const key = turnId + ':' + id;
    if (!pending.has(key)) pending.set(key, rpc('host/automation/read',{id,turnId}).finally(()=>pending.delete(key)));
    const task = await pending.get(key).catch(()=>null);
    if (!card.isConnected || pausing.has(id)) return;
    draw(card,task);
  }
  const observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting) {
        visible.delete(target);
        if (!target.isConnected) observer.unobserve(target);
        continue;
      }
      visible.add(target);
      void refresh(target);
    }
  });
  function refreshVisible() {
    for (const card of visible) {
      if (!card.isConnected) visible.delete(card);
      else if (!pausing.has(card.dataset.automationId)) void refresh(card);
    }
  }
  document.addEventListener('visibilitychange',refreshVisible);
  setInterval(refreshVisible,60000);
  return {
    refreshVisible,
    observe(body,turnId) {
      for (const card of body.querySelectorAll('.automation-card[data-automation-id]')) {
        if (!isAutomationId(card.dataset.automationId)) continue;
        if (records.has(card)) continue;
        records.set(card,{turnId,lines:Array.from(card.children,line=>line.textContent)});
        observer.observe(card);
      }
    },
    reset() {
      observer.disconnect();
      visible.clear();
    },
  };
}
