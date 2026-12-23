import { highlightDraft } from './code-highlight.js';

// The textarea owns the text, selection, IME, undo stack and clipboard. Only
// paint the mirror when its content and line layout match the native control.
export function attachPromptHighlight(input, mirror) {
  if (!mirror) return () => {};
  let composing = false;
  const syncScroll = () => {
    if (mirror.hidden) return;
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  };
  function layout() {
    if (!mirror.hasChildNodes()) return;
    const style = getComputedStyle(input);
    // The app changes font size and padding when the keyboard or device rotates.
    mirror.style.fontSize = style.fontSize;
    mirror.style.lineHeight = style.lineHeight;
    mirror.style.padding = style.padding;
    mirror.style.width = input.clientWidth + 'px';
    mirror.hidden = false;
    if (!input.clientWidth || Math.abs(input.scrollHeight - mirror.scrollHeight) > 1) {
      mirror.hidden = true;
    }
    syncScroll();
  }
  function refresh() {
    const source = input.value;
    const html = composing ? null : highlightDraft(source);
    mirror.hidden = true;
    if (!html) {
      mirror.replaceChildren();
      return;
    }
    mirror.innerHTML = html;
    if (mirror.textContent !== source) {
      mirror.replaceChildren();
      return;
    }
    mirror.classList.toggle('trailing-newline', source.endsWith('\n'));
    layout();
  }
  input.addEventListener('compositionstart', () => { composing = true; refresh(); });
  input.addEventListener('compositionend', () => { composing = false; refresh(); });
  input.addEventListener('scroll', syncScroll, { passive: true });
  new ResizeObserver(layout).observe(input);
  window.addEventListener('pageshow', refresh);
  refresh();
  return refresh;
}
