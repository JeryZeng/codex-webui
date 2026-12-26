// The owner (browser or iOS) uses its own authenticated WebSocket for signaling
// and captions. Native handoffs produce the normal thread/turn/item events.
export function installVoice({rpc, t, toast, runtime, target, connected, socketReady, prepare, permission, permissionLabel}) {
  const el = name => document.getElementById('voice' + name);
  const panel = el('Panel'), audio = el('Audio'), status = el('Status');
  const buttons = document.querySelectorAll('[aria-controls="voicePanel"]');
  const native = window.webkit?.messageHandlers?.codexVoice;
  // On iOS, preparation can use SSE + HTTP. The App opens its own signaling
  // socket for the chosen runtime. Browser calls use the page's socket.
  const available = () => connected() && (Boolean(native) || socketReady());
  const unavailableMessage = () => native ? 'Connecting to Codex…' : 'Voice requires a connected WebSocket.';
  let current;
  // Changing the viewed thread or reconnecting the page does not move an
  // established native call. Its original thread and permissions stay visible.
  function leave() {
    if (!current?.nativeId) end();
  }
  function nativeState(state, restoring = false) {
    if (!state?.id) return;
    if (restoring && !current && state.status !== 'ended') current = {nativeId:state.id};
    if (state.id !== current?.nativeId) return;
    if (state.status === 'ended') return end(state.error, true);
    // The native overlay owns the captions, microphone and hang-up controls.
    show(false);
    delete panel.dataset.state;
  }
  if (native) {
    window.addEventListener('codex-voice', e => nativeState(e.detail));
    const sync = async () => {
      if (document.hidden) return;
      const before = current;
      try {
        const state = await native.postMessage({action:'sync'});
        if (current === before) nativeState(state, true);
      } catch {}
    };
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pageshow', sync);
    void sync();
  }

  function show(visible) {
    panel.hidden = !visible;
    for (const button of buttons) button.setAttribute('aria-expanded', String(visible));
  }
  function end(message, remote = false) {
    const call = current;
    current = null;
    show(false);
    delete panel.dataset.state;
    for (const name of ['User', 'Reply']) {
      el(name).textContent = '';
      el(name).parentElement.hidden = true;
    }
    el('Captions').hidden = true;
    if (call?.nativeId) {
      if (!remote) native.postMessage({action:'stop', id:call.nativeId}).catch(() => toast(t('Could not confirm voice shutdown')));
    } else if (call) {
      clearTimeout(call.timeout);
      clearTimeout(call.disconnect);
      call.stream?.getTracks().forEach(track => track.stop());
      call.pc?.close();
      audio.pause();
      audio.srcObject = null;
      if (!remote && call.threadId && available())
        rpc('host/voice/stop', {threadId:call.threadId}).catch(() => toast(t('Could not confirm voice shutdown')));
    }
    if (message) toast(t(message), 5500);
  }
  function showPermission() {
    el('Hint').textContent = permissionLabel() + ' · ' + t('Spoken requests can run tasks. Your draft stays unsent.')
      + (native ? ' ' + t('Voice continues in the background and stays with this chat until you hang up.')
        + ' ' + t('The call title and environment may appear on your lock screen.') : '');
  }
  function toggle() {
    if (current?.nativeId) {
      const call = current;
      native.postMessage({action:'toggle',id:call.nativeId}).then(ok => {
        if (ok) nativeState({id:call.nativeId});
        else if (current === call) end('Voice disconnected.', true);
      }).catch(() => toast(t('Voice disconnected.')));
      return;
    }
    if (!panel.hidden) return end();
    if (!window.isSecureContext) return toast(t('Microphone access requires HTTPS or localhost.'), 5000);
    if (!native && (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection))
      return toast(t('This browser does not support voice.'), 5000);
    if (!available()) return toast(t(unavailableMessage()), 5000);
    status.textContent = t('Voice conversation');
    showPermission();
    el('You').textContent = t('You');
    el('Start').hidden = false;
    el('End').textContent = t('Cancel');
    el('Mute').hidden = el('Sound').hidden = true;
    show(true);
    el('Start').focus({preventScroll:true});
  }
  function controls(call) {
    const muted = !call.track.enabled;
    panel.dataset.state = muted ? 'muted' : 'live';
    status.textContent = t(muted ? 'Mic off' : 'Listening');
    el('Mute').textContent = t(muted ? 'Unmute mic' : 'Mute mic');
    el('Sound').textContent = t(audio.muted || call.blocked ? 'Play audio' : 'Mute audio');
    el('Mute').hidden = el('Sound').hidden = false;
  }
  async function play(call) {
    try { await audio.play(); }
    catch {
      if (current !== call) return;
      call.blocked = true;
      if (call.open) controls(call);
    }
  }
  function failed(call) {
    if (current === call) end('Voice connection failed. Check WebRTC connectivity and your Codex login.');
  }
  async function start() {
    if (current || panel.hidden) return;
    if (!available()) return end(unavailableMessage());
    const call = current = {permission:permission()};
    panel.dataset.state = 'connecting';
    status.textContent = t('Connecting voice…');
    el('Start').hidden = true;
    el('End').textContent = t('Hang up');
    el('Hint').textContent = t('Hanging up leaves running tasks active.');
    audio.muted = false;
    try {
      if (native) {
        const prepared = await prepare(() => current === call);
        if (current !== call) return;
        if (!prepared || !available() || permission() !== call.permission) return end('Check the current task and try voice again.');
        call.nativeId = crypto.randomUUID();
        const label = target();
        const ok = await native.postMessage({action:'start', id:call.nativeId, runtime, ...prepared,
          callTitle:[Array.from(label.title).slice(0,40).join(''), Array.from(label.environment).slice(0,40).join('')].join(' · '),
          target:[label.environment.slice(0,48), label.title.slice(0,96), permissionLabel()].join(' · ')});
        if (ok) nativeState({id:call.nativeId});
        else if (current === call) end('Could not start Codex voice. Check the CLI version, account and thread settings.', true);
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true, noiseSuppression:true}});
      if (current !== call) return stream.getTracks().forEach(track => track.stop());
      call.stream = stream;
      call.track = stream.getAudioTracks()[0];
      call.track.enabled = false;
      call.track.onended = () => { if (current === call) end('Microphone disconnected.'); };
      call.timeout = setTimeout(() => failed(call), 40000);
      const pc = call.pc = new RTCPeerConnection({iceServers:[]});
      pc.addTrack(call.track, stream);
      pc.ontrack = ({track}) => {
        if (current !== call || track.kind !== 'audio') return;
        audio.srcObject = new MediaStream([track]);
        void play(call);
      };
      pc.onconnectionstatechange = () => {
        if (current !== call) return;
        clearTimeout(call.disconnect);
        if (['failed','closed'].includes(pc.connectionState)) failed(call);
        if (pc.connectionState === 'disconnected') call.disconnect = setTimeout(() => failed(call), 6000);
      };
      const channel = pc.createDataChannel('oai-events');
      channel.onclose = channel.onerror = () => failed(call);
      channel.onopen = () => {
        if (current !== call) return;
        clearTimeout(call.timeout);
        call.track.enabled = true;
        call.open = true;
        controls(call);
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (current !== call) return;
      const prepared = await prepare(() => current === call);
      if (current !== call) return;
      if (!prepared || !available() || permission() !== call.permission) return end('Check the current task and try voice again.');
      call.threadId = prepared.threadId;
      await rpc('host/voice/start', {...prepared, sdp:offer.sdp});
    } catch (error) {
      if (current !== call) return;
      if (native) return failed(call);
      if (!call.stream) return end(error.name === 'NotAllowedError'
        ? 'Allow microphone access in your browser to use voice.' : 'Microphone unavailable.');
      if (error.message === 'Voice is already in use') return end(error.message, true);
      if (error.message === 'Could not start Codex voice') return end('Could not start Codex voice. Check the CLI version, account and thread settings.', true);
      if (!call.threadId) return end('Check the current task and try voice again.');
      failed(call);
    }
  }
  function event(method, data) {
    const call = current;
    if (call?.nativeId || !call?.threadId || call.threadId !== data.threadId) return;
    if (method === 'thread/realtime/closed') return end('Voice disconnected.', true);
    if (method === 'thread/realtime/error') return failed(call);
    if (method === 'thread/realtime/sdp') {
      call.pc.setRemoteDescription({type:'answer', sdp:data.sdp}).catch(() => failed(call));
      return;
    }
    if (!['user','assistant'].includes(data.role) || !method.startsWith('thread/realtime/transcript/')) return;
    const node = el(data.role === 'user' ? 'User' : 'Reply');
    const done = method.endsWith('/done');
    const previous = node.dataset.done === 'true' ? '' : node.textContent;
    node.textContent = (done ? data.text : previous + data.delta).slice(-4000);
    node.dataset.done = String(done);
    node.parentElement.hidden = el('Captions').hidden = false;
    node.parentElement.scrollTop = node.parentElement.scrollHeight;
  }
  for (const button of buttons) button.onclick = toggle;
  el('Start').onclick = start;
  el('End').onclick = () => end();
  el('Mute').onclick = () => {
    if (!current?.open) return;
    current.track.enabled = !current.track.enabled;
    controls(current);
  };
  el('Sound').onclick = () => {
    if (!current?.open) return;
    audio.muted = !current.blocked && !audio.muted;
    current.blocked = false;
    if (!audio.muted) void play(current);
    controls(current);
  };
  window.addEventListener('pagehide', leave);
  return {event, end, leave, settingsChanged() {
    if (!panel.hidden && !current) showPermission();
    if (current && !current.nativeId && current.permission !== permission()) end('Voice ended because permissions changed.');
  }};
}
