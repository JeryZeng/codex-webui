// Browsers require a user gesture to unlock audio. The native app handles
// foreground and background presentation through a single notification path.
export function completionSound() {
  if (window.webkit?.messageHandlers?.mobile || !window.AudioContext) return () => {};
  const recent = new Set();
  let context;
  function unlock() {
    if (context?.state === 'running') return;
    try {
      context ??= new AudioContext();
      context.resume().catch(() => {});
    } catch { /* Audio can be disabled by the browser. */ }
  }
  document.addEventListener('pointerup', unlock, {passive:true});
  document.addEventListener('keydown', unlock);
  return turn => {
    if (turn?.status !== 'completed' || !turn.id || recent.has(turn.id)) return;
    recent.add(turn.id);
    if (recent.size > 64) recent.delete(recent.values().next().value);
    if (context?.state !== 'running') return;
    const start = context.currentTime;
    for (const [frequency, offset] of [[659, 0], [988, 0.105]]) {
      const oscillator = context.createOscillator(), volume = context.createGain();
      const time = start + offset;
      oscillator.frequency.value = frequency;
      volume.gain.setValueAtTime(0, time);
      volume.gain.linearRampToValueAtTime(0.07, time + 0.015);
      volume.gain.exponentialRampToValueAtTime(0.0001, time + 0.32);
      oscillator.connect(volume).connect(context.destination);
      oscillator.start(time);
      oscillator.stop(time + 0.34);
    }
  };
}
