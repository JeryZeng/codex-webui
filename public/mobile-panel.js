// Store separate width ratios for narrow and wide app windows. The native
// bridge scopes thread:@ keys to the SSH destination across reconnects.
export function installPanelResize(wide) {
  const panel = document.querySelector('#sidePanel');
  const grip = document.querySelector('#resizeSidePanel');
  if (!panel || !grip) return;
  const native = window.webkit?.messageHandlers?.codexDrafts;
  const key = () => 'thread:@panel-width-' + (wide.matches ? 'wide' : 'narrow');
  let drag, revision = 0;
  function display(percent) {
    if (percent > 0 && percent <= 94) panel.style.setProperty('--panel-size', percent + 'vw');
    else panel.style.removeProperty('--panel-size');
  }
  async function restore() {
    const version = ++revision, name = key();
    drag = null;
    display(Number(localStorage.getItem(name)));
    if (!native) return;
    try {
      const value = await native.postMessage({key:name});
      if (version === revision && value) display(Number(value));
    } catch { /* Keep the current WebView preference. */ }
  }
  function save(reset) {
    revision++;
    const name = key(), value = reset ? '' : String(Math.min(94, 100 * panel.offsetWidth / innerWidth));
    if (reset) display(0);
    localStorage.setItem(name, value);
    native?.postMessage({key:name,value}).catch(()=>{});
  }
  grip.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    revision++;
    grip.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId, x:event.clientX, width:panel.offsetWidth, moved:false};
  });
  grip.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const delta = drag.x - event.clientX;
    if (!drag.moved && Math.abs(delta) < 5) return;
    drag.moved = true;
    display(Math.max(1, Math.min(94, 100 * (drag.width + delta) / innerWidth)));
  });
  grip.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.id) return;
    save(!drag.moved);
    drag = null;
  });
  grip.addEventListener('lostpointercapture', event => {
    if (event.pointerId === drag?.id) restore();
  });
  grip.addEventListener('click', event => {
    if (!event.detail) save(true); // Keyboard and assistive activation
  });
  grip.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    display(Math.min(94, 100 * (panel.offsetWidth + (event.key === 'ArrowLeft' ? 24 : -24)) / innerWidth));
    save(false);
  });
  wide.addEventListener('change', restore);
  restore();
}
