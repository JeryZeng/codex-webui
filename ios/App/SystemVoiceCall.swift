import AVFoundation
import CallKit
import WebRTC

/// One provider for the lifetime of the single outgoing voice session.
/// Each callback is scoped to this call, including late audio changes.
@MainActor
final class SystemVoiceCall: NSObject, @preconcurrency CXProviderDelegate {
    private let uuid = UUID()
    private let provider: CXProvider
    private let controller = CXCallController()
    private let name: String
    private weak var call: VoiceCall?
    private var pending: CheckedContinuation<Bool, Error>?
    private var registered = false
    private var started = false
    private var activated = false
    private var finished = false
    private var pendingMute: UUID?

    init(call: VoiceCall, name: String) {
        self.call = call
        self.name = name
        let config = CXProviderConfiguration()
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.generic]
        config.supportsVideo = false
        config.includesCallsInRecents = false
        provider = CXProvider(configuration: config)
        super.init()
        provider.setDelegate(self, queue: .main)
    }

    /// A successful transaction request alone is not permission to start media.
    func start() async throws -> Bool {
        try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            if registered { requestStart() }
        }
    }

    func providerDidBegin(_ provider: CXProvider) {
        guard !registered, !finished else { return }
        registered = true
        if pending != nil { requestStart() }
    }

    private func requestStart() {
        let handle = CXHandle(type: .generic, value: name)
        let action = CXStartCallAction(call: uuid, handle: handle)
        controller.request(CXTransaction(action: action)) { [weak self] error in
            guard let error else { return }
            Task { @MainActor in self?.rejected(error) }
        }
    }

    private func rejected(_ error: Error) {
        guard let pending, !finished else { return }
        self.pending = nil
        let issue = error as NSError
        // On devices without a usable provider, keep the existing in-app mode.
        // Do not start over an active or protected call.
        let missing = issue.domain == CXErrorDomainRequestTransaction &&
            [CXErrorCodeRequestTransactionError.unentitled, .unknownCallProvider]
                .contains(where: { $0.rawValue == issue.code })
        let unavailable = issue.domain == NSCocoaErrorDomain &&
            [NSXPCConnectionInterrupted, NSXPCConnectionInvalid].contains(issue.code)
        if (missing || unavailable), controller.callObserver.calls.isEmpty {
            pending.resume(returning: false)
        } else {
            pending.resume(throwing: error)
        }
    }

    func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        guard action.callUUID == uuid, let pending, !finished else { action.fail(); return }
        self.pending = nil
        do {
            try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat,
                                                            options: [.allowBluetoothHFP, .defaultToSpeaker])
        } catch {
            action.fail()
            pending.resume(throwing: error)
            return
        }
        started = true
        let update = CXCallUpdate()
        update.remoteHandle = action.handle
        update.localizedCallerName = name
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        provider.reportCall(with: uuid, updated: update)
        provider.reportOutgoingCall(with: uuid, startedConnectingAt: Date())
        action.fulfill()
        pending.resume(returning: true)
    }

    func connected() {
        guard started, !finished else { return }
        provider.reportOutgoingCall(with: uuid, connectedAt: Date())
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        guard started, !finished, !activated else { return }
        activated = true
        let audio = RTCAudioSession.sharedInstance()
        audio.audioSessionDidActivate(audioSession)
        audio.isAudioEnabled = true
        call?.systemAudioChanged(true)
    }

    private func deactivate(_ session: AVAudioSession) {
        guard activated else { return }
        activated = false
        let audio = RTCAudioSession.sharedInstance()
        audio.isAudioEnabled = false
        audio.audioSessionDidDeactivate(session)
    }

    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        guard activated, !finished else { return }
        deactivate(audioSession)
        call?.systemAudioChanged(false)
    }

    func requestMute(_ muted: Bool) {
        guard started, !finished else { return }
        let action = CXSetMutedCallAction(call: uuid, muted: muted)
        let actionID = action.uuid
        pendingMute = actionID
        controller.request(CXTransaction(action: action)) { [weak self] error in
            guard error != nil else { return }
            Task { @MainActor in
                guard let self, self.pendingMute == actionID else { return }
                self.pendingMute = nil
                // A failed unmute leaves the microphone closed. Never undo a local mute.
                if muted { self.call?.stop("Voice disconnected.") }
            }
        }
    }

    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        guard started, !finished, action.callUUID == uuid, let call else { action.fail(); return }
        pendingMute = nil
        if call.applyMute(action.isMuted) { action.fulfill() } else { action.fail() }
    }

    func requestEnd() {
        guard started, !finished else { call?.stop(); return }
        controller.request(CXTransaction(action: CXEndCallAction(call: uuid))) { [weak self] error in
            guard error != nil else { return }
            Task { @MainActor in self?.call?.stop() }
        }
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        guard !finished, action.callUUID == uuid else { action.fail(); return }
        started = false
        action.fulfill()
        call?.stop()
    }

    func providerDidReset(_ provider: CXProvider) {
        guard !finished else { return }
        // A simulator or unsupported device may have no CallKit service at all.
        if !started, let pending, controller.callObserver.calls.isEmpty {
            self.pending = nil
            pending.resume(returning: false)
            return
        }
        started = false
        call?.stop("Voice disconnected.")
    }

    func provider(_ provider: CXProvider, timedOutPerforming action: CXAction) {
        guard !finished, (action as? CXCallAction)?.callUUID == uuid else { return }
        call?.stop("Voice disconnected.")
    }

    func finish(failed: Bool) {
        guard !finished else { return }
        finished = true
        call = nil
        pending?.resume(throwing: CancellationError())
        pending = nil
        if started { provider.reportCall(with: uuid, endedAt: Date(), reason: failed ? .failed : .remoteEnded) }
        deactivate(.sharedInstance())
        provider.invalidate()
    }
}
