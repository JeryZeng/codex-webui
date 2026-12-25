import { codexIcon } from './codex-icons.js';
import { threadInputErrorMessage } from './bridge-errors.js';

export function messageActions({ t, toast, rpc, current, running, drafts, input, images, commandDialog,
  attachmentsPending, composerChanged, sendParams, reload, forked, refresh }) {
  const menu = document.querySelector('#messageActionsMenu');
  const dialog = document.querySelector('#historyDialog');
  const banner = document.querySelector('#editingMessage');
  const conversation = document.querySelector('#conversation');
  const queue = document.querySelector('#messageQueue');
  const composer = input.form;
  const entries = new WeakMap();
  let anchor, edit, generation = 0, pending = false, reverting;
  const cancel = banner.querySelector('button');
  const revert = menu.querySelector('[data-action=revert]');

  function blocked() {
    if (!queue.hidden) return 'Handle queued messages before changing history.';
    if (running()) return 'Wait for the current turn to finish.';
    if (attachmentsPending()) return 'Uploading attachments…';
  }
  function sync() {
    const disabled = !!(edit || blocked());
    if (disabled === conversation.hasAttribute('data-history-blocked')) return;
    conversation.toggleAttribute('data-history-blocked', disabled);
    for (const button of conversation.querySelectorAll('[data-action=edit]'))
      button.setAttribute('aria-disabled', String(disabled));
    revert.setAttribute('aria-disabled', String(disabled));
  }
  new MutationObserver(sync).observe(queue, { attributes:true, attributeFilter:['hidden'] });

  function button(action, icon, label) {
    const node = document.createElement('button');
    node.type = 'button';
    node.dataset.action = action;
    node.title = t(label);
    node.setAttribute('aria-label', node.title);
    node.innerHTML = codexIcon(icon);
    return node;
  }
  function decorate(el, turnId, content, opening) {
    if (el.dataset.optimisticUser || !turnId || turnId === 'optimistic') return;
    const previous = entries.get(el);
    entries.set(el, { turnId, content, opening });
    if (previous?.opening === opening && !!previous.content.text === !!content.text) return;
    let meta = el.querySelector('.user-message-meta');
    if (!meta) {
      meta = document.createElement('div');
      meta.className = 'user-message-meta';
      const time = el.querySelector('time');
      if (time) meta.append(time);
      el.append(meta);
    }
    meta.querySelector('.message-actions')?.remove();
    const actions = document.createElement('div');
    actions.className = 'message-actions';
    if (content.text) actions.append(button('copy','copy','Copy message'));
    if (opening) {
      const pencil = button('edit','pencil','Edit message');
      pencil.setAttribute('aria-disabled', String(!!(edit || blocked())));
      const more = button('more','ellipsis','More message actions');
      more.setAttribute('aria-controls', menu.id);
      more.setAttribute('aria-expanded', 'false');
      actions.append(pencil, more);
    }
    if (actions.childElementCount) meta.append(actions);
  }

  function closeMenu() {
    if (menu.matches(':popover-open')) menu.hidePopover();
  }
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') {
      anchor?.setAttribute('aria-expanded', 'false');
      anchor = null;
    }
  });
  conversation.addEventListener('scroll', closeMenu);
  window.addEventListener('resize', closeMenu);
  function showMenu(node) {
    anchor = node;
    node.setAttribute('aria-expanded', 'true');
    revert.setAttribute('aria-disabled', String(!!(edit || blocked())));
    menu.showPopover();
    const rect = node.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(rect.right, innerWidth - 8) - menu.offsetWidth) + 'px';
    menu.style.top = Math.max(8, rect.bottom + menu.offsetHeight + 12 < innerHeight
      ? rect.bottom + 4 : rect.top - menu.offsetHeight - 4) + 'px';
    menu.querySelector('button').focus({preventScroll:true});
  }

  function focus() {
    input.focus({preventScroll:true});
    input.setSelectionRange(input.value.length, input.value.length);
    input.scrollTop = input.scrollHeight;
  }
  function reset() {
    generation++;
    closeMenu();
    if (dialog.open) dialog.close('cancel');
    edit = null;
    banner.hidden = true;
    composer.inert = false;
    sync();
  }
  cancel.onclick = async () => {
    if (pending) return;
    const id = current();
    reset();
    composerChanged(false);
    await drafts.open('thread:' + id);
    if (id === current()) focus();
  };

  function confirmChange(count, resend) {
    dialog.querySelector('strong').textContent = t(resend ? 'Edit and resend?' : 'Revert to before this message?');
    dialog.querySelector('p').textContent = t('This removes the selected turn and all later turns ({count} total). File changes will remain.', {count})
      + ' ' + t(resend ? 'Your edited message will be sent.' : 'The original message will be added to your draft.');
    dialog.querySelector('.danger').textContent = t(resend ? 'Confirm and send' : 'Confirm revert');
    dialog.returnValue = 'cancel';
    dialog.showModal();
    return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {once:true}));
  }

  async function perform(action, entry) {
    if (!entry || pending || !current()) return;
    const threadId = current(), ticket = generation;
    const valid = () => ticket === generation && threadId === current();
    const target = {threadId, turnId:entry.turnId};
    const resend = action === 'resend';
    if (!resend && edit) return toast(t('Finish editing the current message first.'));
    if (action === 'fork' && attachmentsPending()) return toast(t('Uploading attachments…'));
    if (action !== 'fork' && blocked()) return toast(t(blocked()));
    if (action === 'edit') {
      edit = entry;
      banner.hidden = false;
      composerChanged(true);
      drafts.preview(entry.content);
      sync();
      focus();
      return;
    }
    if (resend && !input.value.trim() && !images.length) return;
    pending = true;
    cancel.disabled = true;
    try {
      if (action === 'fork') {
        const {thread} = await rpc('host/thread/forkAt', target);
        if (valid()) await forked(thread);
        return;
      }
      const preview = await rpc('host/thread/revertPreview', target);
      if (!valid() || !await confirmChange(preview.count, resend) || !valid()) return;
      if (blocked()) return toast(t(blocked()));
      const content = resend ? { text:input.value.trim(), images:images.slice() } : entry.content;
      if (resend && !content.text && !content.images.length) return;
      const params = resend && sendParams(content);
      composer.inert = true;
      reverting = threadId;
      await rpc('host/thread/revert', {...target, ...preview});
      // The history change succeeded. Never repeat it if the separate send fails.
      let restore = !resend;
      if (resend) {
        try { await rpc('turn/start', params); }
        catch {
          restore = true;
          toast(t('History reverted. Send unconfirmed. Check the conversation before retrying.'), 6500);
        }
      }
      refresh();
      if (valid()) await reload(threadId);
      if (restore) {
        await drafts.append(content, 'thread:' + threadId);
        if (current() === threadId) focus();
      }
    } catch (error) {
      if (valid()) toast(t(threadInputErrorMessage(error)), 5200);
    } finally {
      composer.inert = false;
      reverting = null;
      pending = false;
      cancel.disabled = false;
      sync();
    }
  }

  conversation.addEventListener('click', async event => {
    const node = event.target.closest('.message-actions button');
    if (!node) return;
    const entry = entries.get(node.closest('.user-turn'));
    if (node.dataset.action === 'more') return showMenu(node);
    if (node.dataset.action === 'copy') {
      try { await navigator.clipboard.writeText(entry.content.text); toast(t('Copied')); }
      catch { commandDialog('Copy message', entry.content.text); }
    } else perform('edit', entry);
  });
  menu.addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.action;
    if (!action || !anchor?.isConnected) return;
    const entry = entries.get(anchor.closest('.user-turn'));
    closeMenu();
    perform(action, entry);
  });
  return { decorate, sync, reset, get editing() { return !!edit; }, get pending() { return pending; },
    resend: () => perform('resend', edit),
    reverting: id => id === reverting,
    reverted(id) {
      if (id === reverting) return;
      refresh();
      if (id === current()) reload(id);
    },
  };
}
