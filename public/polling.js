// Events update the conversation immediately. Periodic reads also cover
// missed notifications, detached threads and changes from another client.
export const remoteRuntime = id => !!id && id !== 'windows' && id !== 'wsl';

export function historyInterval(runtime, running, streaming, hidden) {
  if (hidden) return null;
  if (!remoteRuntime(runtime)) return running ? 800 : 2400;
  if (!running) return 8000;
  // Remote reconciliation loads the whole running turn over SSH.
  return streaming ? 6000 : 2000;
}

export function listInterval(runtime, recent, hidden) {
  if (hidden) return null;
  return remoteRuntime(runtime) ? 12000 : recent ? 6000 : 3000;
}
