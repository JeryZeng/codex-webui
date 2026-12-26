import AVFoundation
import UIKit
import WebRTC

// The page chooses the conversation. Audio, SDP, captions and the call's
// WebSocket stay here, independent of WebKit's foreground connection.
@MainActor
final class VoiceCall {
    typealias Fields = [String: Any]
    // The input processor belongs to the factory. Only the active call
    // enables it, and mute/background/teardown clear its short PCM window.
    private static let capture = VoiceSamples()
    private static let processing = RTCDefaultAudioProcessingModule(
        config: nil, capturePostProcessingDelegate: capture, renderPreProcessingDelegate: nil)
    private static let factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        let config = RTCAudioSessionConfiguration.webRTC()
        config.category = AVAudioSession.Category.playAndRecord.rawValue
        config.mode = AVAudioSession.Mode.voiceChat.rawValue
        config.categoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
        RTCAudioSessionConfiguration.setWebRTC(config)
        return RTCPeerConnectionFactory(audioDeviceModuleType: .platformDefault, bypassVoiceProcessing: false,
                                        encoderFactory: nil, decoderFactory: nil, audioProcessingModule: processing)
    }()

    let id: String
    private let thread: String
    private let displayName: String
    private var system: SystemVoiceCall?
    private var audioReady = false
    private var ending = false
    private var inAppOnly = false
    private let update: (Fields) -> Void
    private let events = VoiceEvents()
    private var socket: URLSessionWebSocketTask?
    private var peer: RTCPeerConnection?
    var inputSamples: VoiceSamples { Self.capture }
    let outputSamples = VoiceSamples()
    private var playback: RTCAudioTrack?
    private var mic: RTCAudioTrack?
    private var micSender: RTCRtpSender?
    private var channel: RTCDataChannel?
    private var timeout, outage, receiveTask, heartbeat: Task<Void, Never>?
    private var observers = [NSObjectProtocol]()
    private var active = false
    private var stopped = false
    private var muted = false
    private var silent = false
    private var interrupted = false
    private var awaitingPong = false
    private var transcript = VoiceTranscript()
    private var captionSource = [String: Bool]()
    private static weak var owner: VoiceCall?

    init(id: String, thread: String, displayName: String, update: @escaping (Fields) -> Void) {
        self.id = id
        self.thread = thread
        self.displayName = displayName
        self.update = update
    }

    func start(session: WebSession, runtime: String, settings: Fields) async {
        guard !stopped else { return }
        guard Self.owner == nil else { return stop("Voice is already in use") }
        Self.owner = self
        guard await AVCaptureDevice.requestAccess(for: .audio) else { return stop("Microphone access denied") }
        guard !stopped, UIApplication.shared.applicationState != .background else { return stop() }
        do {
            timeout = deadline(seconds: 40)
            let factory = Self.factory
            let audio = RTCAudioSession.sharedInstance()
            audio.useManualAudio = true
            audio.isAudioEnabled = false
            let system = SystemVoiceCall(call: self, name: displayName)
            self.system = system
            let managed = try await system.start()
            guard !stopped, !ending else { return }
            if managed && muted { system.requestMute(true) }
            if !managed {
                system.finish(failed: false)
                self.system = nil
                guard UIApplication.shared.applicationState == .active else { return stop() }
                audio.useManualAudio = false
                audioReady = true
                inAppOnly = true
            }
            observeAudio()
            publish()
            var target = URLComponents(url: session.origin.appendingPathComponent("ws"), resolvingAgainstBaseURL: false)!
            target.queryItems = [URLQueryItem(name: "runtime", value: runtime)]
            var request = try session.request(target.url!)
            target.scheme = "ws"
            request.url = target.url
            request.timeoutInterval = 60
            request.setValue(session.origin.absoluteString.dropLast().description, forHTTPHeaderField: "Origin")
            let socket = session.http.webSocketTask(with: request)
            socket.maximumMessageSize = 8 * 1024 * 1024
            self.socket = socket
            socket.resume()
            listen(socket)
            try await send(["type":"watch", "threadId":NSNull(), "commands":[]])

            guard !stopped, !ending else { return }
            let config = RTCConfiguration()
            config.sdpSemantics = .unifiedPlan
            let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
            events.change = { [weak self] event in self?.changed(event) }
            guard let peer = factory.peerConnection(with: config, constraints: constraints, delegate: events)
            else { return fail() }
            self.peer = peer
            let mic = factory.audioTrack(with: factory.audioSource(with: constraints), trackId: "microphone")
            mic.isEnabled = false
            self.mic = mic
            guard let sender = peer.add(mic, streamIds: ["voice"]),
                  let channel = peer.dataChannel(forLabel: "oai-events", configuration: RTCDataChannelConfiguration())
            else { return fail() }
            micSender = sender
            self.channel = channel
            channel.delegate = events
            let offer = try await peer.offer(for: constraints)
            guard !stopped, !ending else { return }
            try await peer.setLocalDescription(offer)
            guard !stopped, !ending else { return }
            try await send(["id":1, "type":"rpc", "method":"host/voice/start",
                            "params":["threadId":thread, "settings":settings, "sdp":offer.sdp]])
        } catch { fail() }
    }

    private func send(_ fields: Fields) async throws {
        guard !stopped, let socket else { throw CancellationError() }
        let data = try JSONSerialization.data(withJSONObject: fields)
        try await socket.send(.string(String(decoding: data, as: UTF8.self)))
    }

    private func listen(_ socket: URLSessionWebSocketTask) {
        receiveTask = Task { [weak self] in
            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
                    guard let self, !stopped else { return }
                    guard case .string(let text) = message,
                          let body = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? Fields else { continue }
                    try await incoming(body)
                }
            } catch { self?.fail() }
        }
        heartbeat = Task { [weak self] in
            do {
                while !Task.isCancelled {
                    try await Task.sleep(for: .seconds(15))
                    guard let self, !stopped else { return }
                    if awaitingPong { return fail() }
                    awaitingPong = true
                    socket.sendPing { [weak self] error in
                        Task { @MainActor in
                            if error != nil { self?.fail() }
                            self?.awaitingPong = false
                        }
                    }
                }
            } catch { self?.fail() }
        }
    }

    private func incoming(_ body: Fields) async throws {
        switch body["type"] as? String {
        case "rpc/error":
            if body["error"] as? String == "Voice is already in use" { return stop("Voice is already in use") }
            return fail()
        case "bridge/status":
            if body["status"] as? String == "disconnected" { stop("Voice disconnected.") }
        case "codex/notification":
            guard let event = body["payload"] as? Fields, let params = event["params"] as? Fields,
                  params["threadId"] as? String == thread, let method = event["method"] as? String else { return }
            switch method {
            case "thread/realtime/sdp":
                guard let sdp = params["sdp"] as? String, let peer else { return fail() }
                try await peer.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: sdp))
                guard !stopped, !ending else { return }
                playback?.remove(outputSamples)
                playback = peer.receivers.compactMap { $0.track as? RTCAudioTrack }.first
                playback?.add(outputSamples)
                applySound()
            case "thread/realtime/transcript/delta", "thread/realtime/transcript/done":
                guard let role = params["role"] as? String, ["user", "assistant"].contains(role) else { return }
                let done = method.hasSuffix("/done")
                caption(role, params[done ? "text" : "delta"] as? String, done, direct: false)
            case "thread/realtime/closed": stop("Voice disconnected.")
            case "thread/realtime/error": fail()
            default: break
            }
        default: break
        }
    }

    // Some endpoints mirror transcripts on the signaling socket. Use the
    // first live feed for each speaker so overlapping deltas cannot interleave.
    private func caption(_ role: String, _ text: String?, _ done: Bool, direct: Bool) {
        guard let text, !text.isEmpty || done, (captionSource[role] ?? direct) == direct else { return }
        if !text.isEmpty { captionSource[role] = direct }
        transcript.receive(role: role, text: text, done: done)
        publish()
    }

    private func deadline(seconds: Int) -> Task<Void, Never> {
        Task { [weak self] in
            do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
            self?.fail()
        }
    }

    private func changed(_ event: VoiceEvents.Event) {
        guard !stopped else { return }
        switch event {
        case let .caption(role, text, done): caption(role, text, done, direct: true)
        case .open:
            guard !active, !ending else { return }
            active = true
            system?.connected()
            refreshAudio()
        case .connected: outage?.cancel(); outage = nil
        case .disconnected: if outage == nil { outage = deadline(seconds: 10) }
        case .failed: fail()
        }
    }

    private func observeAudio() {
        let center = NotificationCenter.default
        let audio = AVAudioSession.sharedInstance()
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: audio, queue: .main) { [weak self] note in
            let began = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue
            Task { @MainActor in
                self?.interrupted = began
                // Resume only through an explicit unmute after a phone call.
                if began { self?.mute(true) }
            }
        })
        observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: audio, queue: .main) { [weak self] note in
            guard note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt ==
                    AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
            Task { @MainActor in
                self?.mute(true)
                self?.silence(true)
            }
        })
    }

    // Scoped to the microphone sender. Some system audio routes do not
    // deliver usable samples to the optional capture postprocessor.
    func readMicLevel(_ receive: @escaping @MainActor (Double?) -> Void) {
        guard let peer, let micSender, mic?.isEnabled == true else { return receive(nil) }
        peer.statistics(for: micSender) { report in
            let source = report.statistics.values.first {
                $0.type == "media-source" && $0.values["kind"] as? String == "audio"
            }
            let level = (source?.values["audioLevel"] as? NSNumber)?.doubleValue
            Task { @MainActor in receive(level) }
        }
    }

    private func refreshAudio() {
        if active && audioReady { timeout?.cancel() }
        mic?.isEnabled = active && audioReady && !muted && !interrupted && !ending && !stopped
        publish()
    }

    func systemAudioChanged(_ ready: Bool) {
        guard !stopped, !ending else { return }
        audioReady = ready
        if ready { interrupted = false }
        if !ready && !muted { mute(true) }
        refreshAudio()
    }

    // Apply mute immediately. Only CallKit's confirmed action can reopen the mic.
    func mute(_ value: Bool) {
        guard !stopped, !ending, muted != value else { return }
        if value || system == nil { _ = applyMute(value) }
        system?.requestMute(value)
    }

    func applyMute(_ value: Bool) -> Bool {
        guard !stopped, !ending, value || (!interrupted && (audioReady || system == nil)) else { return false }
        muted = value
        refreshAudio()
        return true
    }

    func hangUp() {
        guard !stopped, !ending else { return }
        guard let system else { stop(); return }
        ending = true
        muted = true
        refreshAudio()
        timeout?.cancel()
        timeout = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            self?.stop()
        }
        system.requestEnd()
    }

    private func applySound() {
        for receiver in peer?.receivers ?? [] { receiver.track?.isEnabled = !silent }
    }

    func silence(_ value: Bool) {
        silent = value
        applySound()
        publish()
    }

    func publish() {
        guard !stopped else { return }
        update(["id":id, "threadId":thread, "status":active && audioReady ? "live" : "connecting", "inAppOnly":inAppOnly, "muted":muted, "silent":silent, "captions":transcript.latest, "lines":transcript.lines])
    }

    private func fail() { stop("Voice connection failed. Check WebRTC connectivity and your Codex login.") }

    func stop(_ error: String = "") {
        guard !stopped else { return }
        stopped = true
        if Self.owner === self { Self.owner = nil }
        for job in [timeout, outage, heartbeat, receiveTask] { job?.cancel() }
        for token in observers { NotificationCenter.default.removeObserver(token) }
        observers.removeAll()
        mic?.isEnabled = false
        playback?.remove(outputSamples)
        playback = nil
        if mic != nil { inputSamples.setEnabled(false) }
        outputSamples.setEnabled(false)
        channel?.delegate = nil
        peer?.delegate = nil
        channel?.close()
        peer?.close()
        micSender = nil
        mic = nil
        channel = nil
        peer = nil
        system?.finish(failed: !error.isEmpty)
        system = nil
        // VoiceSessions.disconnect closes only the call owned by this socket.
        socket?.cancel(with: .normalClosure, reason: nil)
        socket = nil
        update(["id":id, "status":"ended", "error":error])
    }
}

// WebRTC invokes its delegates on a signaling queue.
private final class VoiceEvents: NSObject, RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    enum Event { case open, connected, disconnected, failed, caption(String, String, Bool) }
    @MainActor var change: ((Event) -> Void)?
    private func emit(_ event: Event) { Task { @MainActor [weak self] in self?.change?(event) } }
    func dataChannelDidChangeState(_ channel: RTCDataChannel) {
        if channel.readyState == .open { emit(.open) }
        if channel.readyState == .closed { emit(.failed) }
    }
    func dataChannel(_ channel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !buffer.isBinary, buffer.data.count <= 256 * 1024,
              let event = try? JSONSerialization.jsonObject(with: buffer.data) as? [String: Any],
              let type = event["type"] as? String else { return }
        let role: String
        switch type {
        case "conversation.item.input_audio_transcription.delta", "conversation.item.input_audio_transcription.completed":
            role = "user"
        case "response.output_audio_transcript.delta", "response.output_audio_transcript.done",
             "response.audio_transcript.delta", "response.audio_transcript.done":
            role = "assistant"
        default: return
        }
        let done = !type.hasSuffix(".delta")
        if let text = event[done ? "transcript" : "delta"] as? String {
            emit(.caption(role, text, done))
        }
    }
    func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCIceConnectionState) {
        switch state {
        case .connected, .completed: emit(.connected)
        case .disconnected: emit(.disconnected)
        case .failed, .closed: emit(.failed)
        default: break
        }
    }
    func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCSignalingState) {}
    func peerConnection(_ pc: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ pc: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ pc: RTCPeerConnection) {}
    func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCIceGatheringState) {}
    func peerConnection(_ pc: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ pc: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ pc: RTCPeerConnection, didOpen channel: RTCDataChannel) {}
}
