import Accelerate
import AVFoundation
import UIKit

/// Log-spaced microphone bands. The PCM buffer belongs to AudioQueue and
/// never leaves the callback. Only band magnitudes reach the display.
struct VoiceBands {
    static let count = 24
    static let frames = 1024
    static let rate = 24000.0
    private let window = vDSP.window(ofType: Float.self, usingSequence: .hanningDenormalized,
                                     count: frames, isHalfWindow: false)
    private let fft = vDSP.FFT(log2n: 10, radix: .radix2, ofType: DSPSplitComplex.self)
    private static let bins: [Int] = (0...count).map { index in
        let frequency: Double = 90.0 * pow(90.0, Double(index) / Double(count))
        return Int((frequency * Double(frames) / rate).rounded())
    }

    func analyze(_ input: UnsafeBufferPointer<Int16>) -> [CGFloat] {
        guard let fft, input.count == Self.frames else { return [] }
        var real = [Float](repeating: 0, count: Self.frames / 2)
        var imag = real
        for i in real.indices {
            real[i] = Float(input[2*i]) * window[2*i] / 32768
            imag[i] = Float(input[2*i+1]) * window[2*i+1] / 32768
        }
        real.withUnsafeMutableBufferPointer { r in
            imag.withUnsafeMutableBufferPointer { i in
                var split = DSPSplitComplex(realp: r.baseAddress!, imagp: i.baseAddress!)
                fft.forward(input: split, output: &split)
            }
        }
        return (0..<Self.count).map { i in
            var peak: Float = 0
            for k in Self.bins[i]..<max(Self.bins[i]+1, Self.bins[i+1]) {
                peak = max(peak, real[k]*real[k] + imag[k]*imag[k])
            }
            let db = 10 * log10f(max(peak, 1e-10) / (512 * 512))
            return CGFloat(min(1, max(0, (db + 62) / 50)))
        }
    }
}

// Input callbacks can be shorter than one FFT window, especially on Bluetooth.
// Accessed only on the serial audio queue.
private final class SpectrumBuffer {
    private let analyzer = VoiceBands()
    private var samples = [Int16]()
    init() { samples.reserveCapacity(VoiceBands.frames) }

    func append(_ input: UnsafeBufferPointer<Int16>) -> [CGFloat]? {
        var result: [CGFloat]?
        var offset = 0
        while offset < input.count {
            let end = min(input.count, offset + VoiceBands.frames - samples.count)
            samples.append(contentsOf: input[offset..<end])
            if samples.count == VoiceBands.frames {
                result = samples.withUnsafeBufferPointer { analyzer.analyze($0) }
                samples.removeAll(keepingCapacity: true)
            }
            offset = end
        }
        return result
    }
}

@MainActor
final class VoiceSpectrum: UIView {
    private let wave = CAShapeLayer()
    private let halo = CAShapeLayer()
    private let processing = DispatchQueue(label: "mobile.voice.spectrum", qos: .userInitiated)
    private var queue: AudioQueueRef?
    private var generation = 0
    private var lastBuffer: TimeInterval = 0
    private var lastSignal: TimeInterval = 0
    private var bands = [CGFloat](repeating: 0, count: VoiceBands.count)
    private var fallback: Task<Void, Never>?
    weak var call: VoiceCall?
    var listening = false { didSet { if oldValue != listening { refresh() } } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        for line in [halo, wave] {
            line.fillColor = nil
            line.lineCap = .round
            line.lineJoin = .round
            layer.addSublayer(line)
        }
        halo.strokeColor = UIColor.systemBlue.withAlphaComponent(0.18).cgColor
        halo.lineWidth = 7
        wave.strokeColor = UIColor(red: 0.17, green: 0.64, blue: 1, alpha: 1).cgColor
        wave.lineWidth = 3.5
        wave.shadowColor = UIColor.systemBlue.cgColor
        wave.shadowOffset = .zero
        wave.shadowRadius = 5
        wave.shadowOpacity = 0.92
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(refresh), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(stop), name: UIApplication.willResignActiveNotification, object: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        refresh()
    }

    @objc private func refresh() {
        guard listening, window != nil, UIApplication.shared.applicationState == .active else { return stop() }
        guard queue == nil, fallback == nil else { return }
        isHidden = false
        render()
        let token = generation
        // Observe the already active call. Never change its audio category or route.
        var format = AudioStreamBasicDescription(mSampleRate: VoiceBands.rate, mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
            mBytesPerPacket: 2, mFramesPerPacket: 1, mBytesPerFrame: 2, mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
        let analyzer = SpectrumBuffer()
        var input: AudioQueueRef?
        let result = AudioQueueNewInputWithDispatchQueue(&input, &format, 0, processing) { [weak self] q, buffer, _, _, _ in
            let pcm = buffer.pointee.mAudioData.assumingMemoryBound(to: Int16.self)
            let count = Int(buffer.pointee.mAudioDataByteSize) / 2
            let values = analyzer.append(UnsafeBufferPointer(start: pcm, count: count))
            AudioQueueEnqueueBuffer(q, buffer, 0, nil)
            guard let values else { return }
            Task { @MainActor [weak self] in
                guard let self, self.generation == token else { return }
                self.lastBuffer = ProcessInfo.processInfo.systemUptime
                if values.contains(where: { $0 > 0.01 }) { self.lastSignal = self.lastBuffer }
                self.drawWave(values)
            }
        }
        guard result == noErr, let input else { return useLevel() }
        queue = input
        for _ in 0..<3 {
            var buffer: AudioQueueBufferRef?
            guard AudioQueueAllocateBuffer(input, UInt32(VoiceBands.frames * 2), &buffer) == noErr,
                  let buffer, AudioQueueEnqueueBuffer(input, buffer, 0, nil) == noErr else { return useLevel() }
        }
        if AudioQueueStart(input, nil) != noErr { return useLevel() }
        lastSignal = 0
        lastBuffer = ProcessInfo.processInfo.systemUptime
        // Starting successfully does not guarantee callbacks or nonzero samples.
        fallback = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(180)) } catch { return }
                guard let self, self.generation == token else { return }
                let now = ProcessInfo.processInfo.systemUptime
                if now - self.lastBuffer > 0.8 { self.useLevel(); return }
                if now - self.lastSignal > 0.35, let level = await self.call?.inputLevel(),
                   self.generation == token, level > 0.04, self.lastSignal < now - 0.35 {
                    self.useLevel()
                    return
                }
            }
        }
    }

    // A single level is displayed as a waveform over time, not fake frequency data.
    private func useLevel() {
        stop()
        isHidden = false
        render()
        fallback = Task { [weak self] in
            while !Task.isCancelled {
                guard let level = await self?.call?.inputLevel(), !Task.isCancelled, let self else { return }
                self.bands.removeFirst()
                self.bands.append(level)
                self.render()
                do { try await Task.sleep(for: .milliseconds(90)) } catch { return }
            }
        }
    }

    @objc func stop() {
        generation += 1
        fallback?.cancel()
        fallback = nil
        if let current = queue {
            queue = nil
            AudioQueueDispose(current, true)
        }
        bands = Array(repeating: 0, count: VoiceBands.count)
        wave.path = nil
        halo.path = nil
        isHidden = true
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        render()
    }

    private func drawWave(_ values: [CGFloat]) {
        guard values.count == bands.count else { return }
        for i in bands.indices {
            let weight: CGFloat = values[i] > bands[i] ? 0.68 : 0.24
            bands[i] += weight * (values[i] - bands[i])
        }
        render()
    }

    private func render() {
        guard !isHidden, bounds.width > 0, bounds.height > 0 else { return }
        let path = UIBezierPath()
        let width = bounds.width / CGFloat(bands.count)
        let range = min(bounds.midY - 2, UIAccessibility.isReduceMotionEnabled ? 4 : 9)
        for (i, level) in bands.enumerated() {
            let x = (CGFloat(i) + 0.5) * width
            let height = 0.8 + range * sqrt(max(0, min(1, level)))
            path.move(to: CGPoint(x: x, y: bounds.midY - height))
            path.addLine(to: CGPoint(x: x, y: bounds.midY + height))
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        wave.frame = bounds
        halo.frame = bounds
        wave.path = path.cgPath
        halo.path = path.cgPath
        CATransaction.commit()
    }
}
