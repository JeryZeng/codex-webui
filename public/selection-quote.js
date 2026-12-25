// Preserve selected nodes while a snapshot or a streaming delta repaints the
// same answer. Only the latest HTML is needed when the selection moves away.
const deferred = new Map();
function selected(node) {
  const selection = window.getSelection();
  return selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(node);
}
export function paintMessage(body, html, afterPaint) {
  if (selected(body)) {
    deferred.set(body, () => paintMessage(body, html, afterPaint));
    return;
  }
  deferred.delete(body);
  body.innerHTML = html;
  afterPaint?.(body);
}

export function resetQuote() {
  window.codexSelection?.reset?.();
  deferred.clear();
}

document.addEventListener('selectionchange', () => {
  for (const [body, paint] of deferred) {
    if (!body.isConnected) deferred.delete(body);
    else if (!selected(body)) paint();
  }
});
