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
    private let tips = [CAShapeLayer(), CAShapeLayer()]
    private let analyzer = VoiceBands()
    private var heights = Array(repeating: [CGFloat](repeating: 0, count: VoiceBands.count), count: 2)
    private var timer: Timer?
    weak var call: VoiceCall?
    private var sources = [false, false]
    private var foreground = true
    private var micLevel: CGFloat = 0
    private var lastSignal: TimeInterval = 0
    private var lastPoll: TimeInterval = 0
    private var pendingPoll: UUID?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        for (index, bar) in bars.enumerated() {
            let fill = fills[index], tip = tips[index]
            let base = index == 0 ? UIColor(red: 0.06, green: 0.31, blue: 1, alpha: 1)
                                  : UIColor(red: 0.24, green: 0.17, blue: 0.96, alpha: 1)
            let light = index == 0 ? UIColor(red: 0.19, green: 0.90, blue: 1, alpha: 1)
                                   : UIColor(red: 0.61, green: 0.54, blue: 1, alpha: 1)
            fill.colors = [light.withAlphaComponent(0.18).cgColor, light.withAlphaComponent(0.38).cgColor,
                           base.withAlphaComponent(0.56).cgColor]
            fill.locations = [0, 0.66, 1]
            fill.mask = bar
            bar.fillColor = UIColor.white.cgColor
            tip.fillColor = light.cgColor
            tip.shadowColor = light.cgColor
            tip.shadowRadius = 2.5
            tip.shadowOpacity = 0.85
            tip.shadowOffset = .zero
            fill.addSublayer(tip)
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
        micLevel = 0
        lastSignal = 0
    }

    // With only sender loudness available, use a stationary level meter.
    // Each column has a fixed sensitivity. Quiet speech lights the peaks,
    // louder syllables also lift the shorter columns. No scrolling history.
    static func meterLevels(_ level: CGFloat) -> [CGFloat] {
        let profile: [CGFloat] = [0.26, 0.51, 0.35, 0.69, 0.47, 0.85,
                                  0.62, 0.41, 0.76, 1.0, 0.58, 0.84]
        return (0..<VoiceBands.count).map { i in
            let distance = min(i, VoiceBands.count - 1 - i)
            let scale = profile[distance * profile.count / ((VoiceBands.count + 1) / 2)]
            let threshold = (1 - scale) * 0.38
            let amplitude = max(0, level - threshold) / (1 - threshold)
            return amplitude * scale * scale
        }
    }

    private func micBands(_ bands: [CGFloat], call: VoiceCall) -> [CGFloat] {
        let now = ProcessInfo.processInfo.systemUptime
        if bands.contains(where: { $0 > 0.01 }) {
            if lastPoll != 0 { clearMeter() }
            lastSignal = now
            return bands
        }
        guard now - lastSignal >= 0.25 else { return bands }
        if now - lastPoll >= 0.10 && (pendingPoll == nil || now - lastPoll >= 1) {
            if pendingPoll != nil { micLevel = 0 }
            let ticket = UUID()
            pendingPoll = ticket
            lastPoll = now
            call.readMicLevel { [weak self] level in
                guard let self, pendingPoll == ticket else { return }
                pendingPoll = nil
                let value = level ?? 0
                let db = value.isFinite && value > 0 ? 20 * log10(value) : -72
                micLevel = CGFloat(min(1, max(0, (db + 64) / 55)))
            }
        }
        return Self.meterLevels(micLevel)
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
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for i in sources.indices where sources[i] {
            let path = UIBezierPath(), highlights = UIBezierPath()
            for (j, level) in heights[i].enumerated() {
                let height = 1 + range * sqrt(level)
                let rect = CGRect(x: (CGFloat(j) + 0.20) * pitch, y: bounds.height - height,
                                  width: pitch * 0.60, height: height)
                let radius = min(rect.width / 2, height / 2)
                // Keep the baseline exact, including one-point bars at rest.
                path.move(to: CGPoint(x: rect.minX, y: bounds.height))
                path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + radius))
                path.addQuadCurve(to: CGPoint(x: rect.minX + radius, y: rect.minY),
                                  controlPoint: CGPoint(x: rect.minX, y: rect.minY))
                path.addLine(to: CGPoint(x: rect.maxX - radius, y: rect.minY))
                path.addQuadCurve(to: CGPoint(x: rect.maxX, y: rect.minY + radius),
                                  controlPoint: CGPoint(x: rect.maxX, y: rect.minY))
                path.addLine(to: CGPoint(x: rect.maxX, y: bounds.height))
                path.close()
                // The bar mask clips each highlight to its rounded crown.
                if height > 3 {
                    highlights.append(UIBezierPath(rect: CGRect(x: rect.minX, y: rect.minY,
                                                                width: rect.width, height: 1.5)))
                }
            }
            let fill = fills[i], tip = tips[i]
            let energy = Float(sqrt(heights[i].max() ?? 0))
            fill.frame = CGRect(x: CGFloat(i) * (width + 8), y: 0, width: width, height: bounds.height)
            fill.isHidden = false
            fill.opacity = min(1, 0.14 + energy * 1.12)
            tip.frame = fill.bounds
            tip.path = highlights.cgPath
            tip.shadowPath = tip.path
            tip.opacity = reduceMotion ? 0 : energy * 0.8
            bars[i].frame = fill.bounds
            bars[i].path = path.cgPath
        }
        CATransaction.commit()
    }
}
