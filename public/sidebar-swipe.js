import { reducedMotion } from './ui-motion.js';

export function installSidebarSwipe(setOpen) {
  if (!document.documentElement.classList.contains('mobile-device')) return;
  const root = document.querySelector('#app');
  const sidebar = document.querySelector('#sidebar');
  const backdrop = document.querySelector('#sidebarBackdrop');
  const wide = matchMedia('(min-width: 680px)');
  const isOpen = () => document.body.classList.contains('mobile-sidebar-open');
  let swipe;

  function cancel() {
    if (!swipe) return;
    swipe.target.removeEventListener('touchmove', move);
    swipe.target.removeEventListener('touchend', end);
    swipe.target.removeEventListener('touchcancel', cancel);
    swipe = null;
    root.classList.remove('sidebar-swiping');
    sidebar.style.removeProperty('--swipe-offset');
    backdrop.style.removeProperty('--swipe-opacity');
  }

  document.addEventListener('touchstart', event => {
    cancel();
    if (event.touches.length !== 1 || wide.matches || document.querySelector('dialog[open]') ||
        document.body.matches('.summary-panel-open,.side-panel-open') ||
        window.getSelection()?.isCollapsed === false) return;
    const point = event.touches[0], open = isOpen();
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (open ? !sidebar.contains(target) && target !== backdrop
             : point.clientX > 32 || !target.closest('.conversation-shell')) return;
    if (target.closest('input,textarea,select,[contenteditable=true],pre,table,.thread-delete')) return;
    // Horizontal scrolling in a message or attachment strip owns its gesture.
    for (let node = target; node && node !== root; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX)) return;
    }
    swipe = {target, x:point.clientX, y:point.clientY, open, width:sidebar.offsetWidth, dragging:false};
    // Keep blocking listeners off the ordinary scroll path. The original
    // target also receives the release if a streaming update replaces it.
    target.addEventListener('touchmove', move, {passive:false});
    target.addEventListener('touchend', end, {passive:false});
    target.addEventListener('touchcancel', cancel, {passive:true});
  }, {passive:true});

  function move(event) {
    if (!swipe) return;
    if (event.touches.length !== 1 || !event.cancelable || swipe.open !== isOpen()) return cancel();
    const point = event.touches[0];
    const dx = point.clientX - swipe.x, dy = point.clientY - swipe.y;
    if (!swipe.dragging) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if ((swipe.open ? -dx : dx) <= Math.abs(dy) * 1.5) return cancel();
      swipe.dragging = true;
    }
    event.preventDefault();
    if (reducedMotion.matches) return;
    const offset = Math.min(0, Math.max(-swipe.width, dx - (swipe.open ? 0 : swipe.width)));
    sidebar.style.setProperty('--swipe-offset', offset + 'px');
    backdrop.style.setProperty('--swipe-opacity', String(1 + offset / swipe.width));
    root.classList.add('sidebar-swiping');
  }

  function end(event) {
    if (!swipe?.dragging) return cancel();
    if (event.cancelable) event.preventDefault();
    const {open, x} = swipe;
    const distance = (event.changedTouches[0].clientX - x) * (open ? -1 : 1);
    cancel();
    if (distance >= 64 && open === isOpen()) setOpen(!open);
  }
  window.addEventListener('blur', cancel);
  wide.addEventListener('change', cancel);
}
