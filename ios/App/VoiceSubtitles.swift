import UIKit

struct VoiceLine: Equatable {
    let id: Int
    let role: String
    var text: String
}

struct VoiceTranscript {
    private(set) var lines = [VoiceLine]()
    private(set) var latest = [String: String]()
    private var nextID = 0
    private var partial = [String: Int]()

    // Recognition and response events can overlap. A final result replaces
    // its own partial text without moving it past a newer speaker.
    mutating func receive(role: String, text: String, done: Bool) {
        defer { if done { partial[role] = nil } }
        guard !text.isEmpty else { return }
        if let index = lines.firstIndex(where: { $0.id == partial[role] }) {
            lines[index].text = String((done ? text : lines[index].text + text).suffix(4000))
            latest[role] = lines[index].text
        } else {
            nextID += 1
            let line = VoiceLine(id: nextID, role: role, text: String(text.suffix(4000)))
            lines.append(line)
            if lines.count > 3 { lines.removeFirst() }
            latest[role] = line.text
            if !done { partial[role] = line.id }
        }
    }
}

/// One rolling cue per utterance. The caption track never intercepts chat gestures.
@MainActor
final class VoiceSubtitles: UIView {
    private final class Cue: UIView {
        let label = UILabel()
        let speaker = UILabel()
        let viewport = UIView()

        init(_ line: VoiceLine) {
            super.init(frame: .zero)
            backgroundColor = UIColor.black.withAlphaComponent(0.74)
            layer.cornerRadius = 8
            speaker.font = .systemFont(ofSize: 13, weight: .semibold)
            speaker.textColor = line.role == "user" ? .white : UIColor(red: 0.56, green: 0.8, blue: 1, alpha: 1)
            speaker.text = line.role == "user" ? "我" : "Codex"
            label.font = .systemFont(ofSize: 16, weight: .medium)
            label.textColor = .white
            label.numberOfLines = 0
            viewport.clipsToBounds = true
            viewport.addSubview(label)
            addSubview(viewport)
            addSubview(speaker)
            isAccessibilityElement = true
        }

        required init?(coder: NSCoder) { fatalError() }
    }

    private var cues = [Int: Cue]()
    var lines = [VoiceLine]()

    // Lay out from the newest utterance up, clipping long speech at whole lines.
    // Reuse the same labels while streaming and animate only vertical changes.
    func display(width: CGFloat, available: CGFloat) -> CGFloat {
        let duration = UIAccessibility.isReduceMotionEnabled ? 0.0 : 0.35
        let options: UIView.AnimationOptions = [.allowUserInteraction, .beginFromCurrentState, .curveEaseOut]
        var visible = [Int: Cue]()
        var layouts = [(cue: Cue, frame: CGRect, text: CGRect)]()
        var bottom = min(available, 124)
        let limit = bottom
        for line in lines.reversed() where width > 100 && bottom >= 30 {
            let text = line.text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { continue }
            let cue = cues[line.id] ?? Cue(line)
            let tag = ceil(cue.speaker.intrinsicContentSize.width)
            let maxWidth = width - tag - 28
            cue.label.text = String(text.suffix(320))
            cue.accessibilityLabel = (cue.speaker.text ?? "") + "，" + text
            let size = cue.label.sizeThatFits(CGSize(width: maxWidth, height: .greatestFiniteMagnitude))
            let height = ceil(size.height)
            let lineHeight = cue.label.font.lineHeight
            let count = min(visible.isEmpty ? 2 : 1, floor((bottom - 10) / lineHeight))
            guard count >= 1 else { break }
            let shown = min(height, ceil(count * lineHeight))
            let w = height > ceil(lineHeight) ? maxWidth : min(maxWidth, ceil(size.width) + 1)
            let box = CGSize(width: w + tag + 28, height: shown + 10)
            bottom -= box.height
            let target = CGRect(x: floor((width - box.width) / 2), y: bottom, width: box.width, height: box.height)
            cue.speaker.frame = CGRect(x: 10, y: 5, width: tag, height: ceil(lineHeight))
            cue.viewport.frame = CGRect(x: 18 + tag, y: 5, width: w, height: shown)
            let labelFrame = CGRect(x: 0, y: shown - height, width: w, height: height)
            layouts.append((cue, target, labelFrame))
            visible[line.id] = cue
            bottom -= 5
        }
        let top = visible.isEmpty ? limit : bottom + 5
        for (cue, frame, labelFrame) in layouts {
            let target = frame.offsetBy(dx: 0, dy: -top)
            if cue.superview == nil {
                cue.alpha = 0
                cue.frame = target.offsetBy(dx: 0, dy: 14)
                cue.label.frame = labelFrame
                addSubview(cue)
            }
            guard cue.frame != target || cue.label.frame != labelFrame else { continue }
            let scroll = cue.frame.minY != target.minY || cue.label.frame.minY != labelFrame.minY
            UIView.animate(withDuration: scroll ? duration : 0, delay: 0, options: options) {
                cue.alpha = 1
                cue.frame = target
                cue.label.frame = labelFrame
            }
        }
        for (id, cue) in cues where visible[id] == nil {
            UIView.animate(withDuration: duration, delay: 0, options: options) {
                cue.alpha = 0
                cue.frame.origin.y -= cue.bounds.height
            } completion: { _ in cue.removeFromSuperview() }
        }
        cues = visible
        return limit - top
    }
}
