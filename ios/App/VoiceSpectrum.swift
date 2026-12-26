import Accelerate
import UIKit
import WebRTC

// WebRTC owns the PCM buffer. Copy only a short mono window and never block
// its audio callback waiting for the display or FFT.
final class VoiceSamples: NSObject, RTCAudioRenderer, RTCAudioCustomProcessingDelegate {
    static let count = 2048
    private let lock = NSLock()
    private var samples = [Float](repeating: 0, count: count)
    private var rate: Double = 0
    private var cursor = 0
    private var pending = false
    private var enabled = false

    func setEnabled(_ value: Bool) {
        lock.lock()
        defer { lock.unlock() }
        guard enabled != value else { return }
        enabled = value
        reset()
    }

    private func reset() {
        samples = [Float](repeating: 0, count: Self.count)
        cursor = 0
        pending = false
    }

    // A local WebRTC track does not deliver remote renderer callbacks.
    // Read the post-processed microphone frames without modifying them.
    private var captureRate: Double = 0
    func audioProcessingInitialize(sampleRate: Int, channels: Int) {
        captureRate = Double(sampleRate)
    }

    func audioProcessingRelease() { captureRate = 0 }

    func audioProcessingProcess(audioBuffer buffer: RTCAudioBuffer) {
        guard buffer.frames > 0, buffer.channels > 0, lock.try() else { return }
        defer { lock.unlock() }
        guard enabled else { return }
        // WebRTC APM uses 10 ms frames of FloatS16 audio.
        let sampleRate = captureRate > 0 ? captureRate : Double(buffer.frames) * 100
        if rate != sampleRate {
            rate = sampleRate
            reset()
        }
        let source = buffer.rawBuffer(forChannel: 0)
        for i in 0..<buffer.frames {
            samples[cursor] = source[i] / 32768
            cursor = (cursor + 1) % Self.count
        }
        pending = true
    }

    func render(pcmBuffer pcm: AVAudioPCMBuffer) {
        guard lock.try() else { return }
        defer { lock.unlock() }
        guard enabled, pcm.frameLength > 0, pcm.format.channelCount > 0 else { return }
        if rate != pcm.format.sampleRate {
            rate = pcm.format.sampleRate
            reset()
        }
        let step = pcm.stride
        if let source = pcm.int16ChannelData?[0] {
            for i in 0..<Int(pcm.frameLength) {
                samples[cursor] = Float(source[i * step]) / 32768
                cursor = (cursor + 1) % Self.count
            }
        } else if let source = pcm.floatChannelData?[0] {
            for i in 0..<Int(pcm.frameLength) {
                samples[cursor] = source[i * step]
                cursor = (cursor + 1) % Self.count
            }
        } else { return }
        pending = true
    }

    func take() -> (samples: [Float], rate: Double)? {
        lock.lock()
        defer { lock.unlock() }
        guard pending, rate > 0 else { return nil }
        pending = false
        return (Array(samples[cursor...] + samples[..<cursor]), rate)
    }
}

// Both tracks are analyzed separately. Each half runs from bass to treble.
struct VoiceBands {
    static let count = 24
    private let window = vDSP.window(ofType: Float.self, usingSequence: .hanningDenormalized,
                                     count: VoiceSamples.count, isHalfWindow: false)
    private let fft = vDSP.FFT(log2n: 11, radix: .radix2, ofType: DSPSplitComplex.self)

    func levels(_ source: VoiceSamples) -> [CGFloat] {
        guard let fft, let (samples, rate) = source.take() else { return [] }
        var real = [Float](repeating: 0, count: samples.count / 2)
        var imag = real
        for i in real.indices {
            real[i] = samples[2*i] * window[2*i]
            imag[i] = samples[2*i+1] * window[2*i+1]
        }
        real.withUnsafeMutableBufferPointer { r in
            imag.withUnsafeMutableBufferPointer { i in
                var split = DSPSplitComplex(realp: r.baseAddress!, imagp: i.baseAddress!)
                fft.forward(input: split, output: &split)
            }
        }
        let bins = (0...Self.count).map { index -> Int in
            let frequency = 90 * pow(90, Double(index) / Double(Self.count))
            return min(real.count, max(1, Int((frequency * Double(samples.count) / rate).rounded())))
        }
        return (0..<Self.count).map { i in
            var peak: Float = 0
            for k in bins[i]..<min(real.count, max(bins[i]+1, bins[i+1])) {
                peak = max(peak, real[k]*real[k] + imag[k]*imag[k])
            }
            let db = 10 * log10f(max(peak, 1e-10) / (1024 * 1024))
            return CGFloat(min(1, max(0, (db + 74) / 54)))
        }
    }
}

@MainActor
final class VoiceSpectrum: UIView {
    private let bars = [CAShapeLayer(), CAShapeLayer()]
    private let fills = [CAGradientLayer(), CAGradientLayer()]
    private let glints = [CAGradientLayer(), CAGradientLayer()]
    private let analyzer = VoiceBands()
    private var heights = Array(repeating: [CGFloat](repeating: 0, count: VoiceBands.count), count: 2)
    private var timer: Timer?
    weak var call: VoiceCall?
    private var sources = [false, false]
    private var foreground = true
    private var micHistory = [CGFloat](repeating: 0, count: VoiceBands.count)
    private var lastSignal: TimeInterval = 0
    private var lastPoll: TimeInterval = 0
    private var pendingPoll: UUID?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        for (index, bar) in bars.enumerated() {
            let fill = fills[index], glint = glints[index]
            let base = index == 0 ? UIColor.systemBlue : UIColor.systemIndigo
            let tip = index == 0 ? UIColor.systemCyan : UIColor.systemPurple
            fill.colors = [tip.withAlphaComponent(0.24).cgColor, tip.withAlphaComponent(0.48).cgColor,
                           base.withAlphaComponent(0.63).cgColor]
            fill.locations = [0, 0.58, 1]
            fill.mask = bar
            bar.fillColor = UIColor.white.cgColor
            let clear = UIColor.white.withAlphaComponent(0).cgColor
            glint.colors = [clear, UIColor.white.withAlphaComponent(0.58).cgColor, clear]
            glint.startPoint = CGPoint(x: 0, y: 0.45)
            glint.endPoint = CGPoint(x: 1, y: 0.55)
            fill.addSublayer(glint)
            layer.addSublayer(fill)
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resume), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(pause), name: UIApplication.willResignActiveNotification, object: nil)
    }

    required init?(coder: NSCoder) { fatalError() }
    override func didMoveToWindow() {
        super.didMoveToWindow()
        foreground = UIApplication.shared.applicationState == .active
        refresh()
    }
    @objc private func pause() { foreground = false; refresh() }
    @objc private func resume() { foreground = true; refresh() }

    func update(input: Bool, output: Bool) {
        guard sources != [input, output] else { return }
        sources = [input, output]
        refresh()
    }

    private func refresh() {
        let visible = foreground && window != nil
        if !visible || !sources[0] { clearMeter() }
        call?.inputSamples.setEnabled(visible && sources[0])
        call?.outputSamples.setEnabled(visible && sources[1])
        for i in sources.indices where !visible || !sources[i] {
            heights[i] = [CGFloat](repeating: 0, count: VoiceBands.count)
            bars[i].path = nil
            fills[i].isHidden = true
        }
        isHidden = !visible || !sources.contains(true)
        if isHidden {
            timer?.invalidate()
            timer = nil
        } else if timer == nil {
            let timer = Timer(timeInterval: 1.0 / 24, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.tick() }
            }
            RunLoop.main.add(timer, forMode: .common)
            self.timer = timer
        }
        setNeedsLayout()
    }

    private func clearMeter() {
        pendingPoll = nil
        lastPoll = 0
        micHistory = [CGFloat](repeating: 0, count: VoiceBands.count)
    }

    // Prefer measured frequency bands. With no PCM signal, show an actual
    // rolling level history instead of synthesizing frequencies or opening
    // another recording session. Never accept a callback from before mute.
    private func micBands(_ bands: [CGFloat], call: VoiceCall) -> [CGFloat] {
        let now = ProcessInfo.processInfo.systemUptime
        if bands.contains(where: { $0 > 0.01 }) {
            if lastPoll != 0 { clearMeter() }
            lastSignal = now
            return bands
        }
        guard now - lastSignal >= 0.25 else { return bands }
        if now - lastPoll >= 0.12 && (pendingPoll == nil || now - lastPoll >= 1) {
            let ticket = UUID()
            pendingPoll = ticket
            lastPoll = now
            call.readMicLevel { [weak self] level in
                guard let self, pendingPoll == ticket else { return }
                pendingPoll = nil
                let value = level ?? 0
                let db = value.isFinite && value > 0 ? 20 * log10(value) : -72
                micHistory.removeFirst()
                micHistory.append(CGFloat(min(1, max(0, (db + 72) / 60))))
            }
        }
        return micHistory
    }

    private func tick() {
        guard let call else { return }
        for i in sources.indices where sources[i] {
            let bands = i == 0 ? micBands(analyzer.levels(call.inputSamples), call: call)
                               : analyzer.levels(call.outputSamples)
            for j in heights[i].indices {
                let level = bands.isEmpty ? 0 : bands[j]
                let speed: CGFloat = level > heights[i][j] ? 0.58 : 0.26
                heights[i][j] += speed * (level - heights[i][j])
            }
        }
        render()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        render()
    }

    private func render() {
        guard !isHidden, bounds.width > 16, bounds.height > 1 else { return }
        let width = (bounds.width - 8) / 2
        let pitch = width / CGFloat(VoiceBands.count)
        let reduceMotion = UIAccessibility.isReduceMotionEnabled
        let range = reduceMotion ? bounds.height * 0.5 : bounds.height - 1
        let phase = CGFloat((CACurrentMediaTime() / 1.85).truncatingRemainder(dividingBy: 1))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for i in sources.indices where sources[i] {
            let path = UIBezierPath()
            for (j, level) in heights[i].enumerated() {
                let height = 1 + range * sqrt(level)
                let rect = CGRect(x: (CGFloat(j) + 0.19) * pitch, y: bounds.height - height,
                                  width: pitch * 0.62, height: height)
                path.append(UIBezierPath(roundedRect: rect, cornerRadius: min(rect.width, height) / 2))
            }
            // Light moves outward from the center, clipped to live bars only.
            // The same display timer drives both effects and stops in background.
            let fill = fills[i], glint = glints[i]
            let energy = sqrt(heights[i].max() ?? 0)
            fill.frame = CGRect(x: CGFloat(i) * (width + 8), y: 0, width: width, height: bounds.height)
            fill.isHidden = false
            fill.opacity = Float(min(1, 0.32 + energy))
            let beam = width * 0.42
            let travel = (i == 0 ? 1 - phase : phase) * (width + beam)
            glint.frame = CGRect(x: travel - beam, y: 0, width: beam, height: bounds.height)
            glint.opacity = reduceMotion ? 0 : Float(energy)
            bars[i].frame = fill.bounds
            bars[i].path = path.cgPath
        }
        CATransaction.commit()
    }
}
