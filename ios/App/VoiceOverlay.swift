import UIKit

/// The transparent area passes touches to WebKit, including sidebar swipes.
@MainActor
final class VoiceOverlay: UIView {
    private let panel = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
    private let header = UIButton(type: .system)
    private let captions = UITextView()
    private let actions = UIStackView()
    private let mic = UIButton(type: .system)
    private let speaker = UIButton(type: .system)
    private var position: CGPoint?
    private var expanded = true
    private weak var call: VoiceCall?
    private let target: String
    private var status = "连接中"

    init(host: UIView, call: VoiceCall, target: String, open: @escaping () -> Void) {
        self.call = call
        self.target = target
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(self)
        let safe = host.safeAreaLayoutGuide
        let bottom = bottomAnchor.constraint(equalTo: safe.bottomAnchor)
        bottom.priority = .defaultHigh
        NSLayoutConstraint.activate([
            leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            topAnchor.constraint(equalTo: safe.topAnchor), bottom,
            bottomAnchor.constraint(lessThanOrEqualTo: host.keyboardLayoutGuide.topAnchor)
        ])
        addSubview(panel)
        panel.clipsToBounds = true
        panel.layer.cornerRadius = 22
        panel.layer.cornerCurve = .continuous
        panel.layer.borderWidth = 1
        panel.layer.borderColor = UIColor.codexBlue.withAlphaComponent(0.45).cgColor
        panel.contentView.addSubview(header)
        header.titleLabel?.font = .systemFont(ofSize: 14, weight: .semibold)
        header.titleLabel?.lineBreakMode = .byTruncatingTail
        header.addAction(UIAction { [weak self] _ in self?.toggle() }, for: .touchUpInside)
        header.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(movePanel)))
        panel.contentView.addSubview(captions)
        captions.font = .preferredFont(forTextStyle: .subheadline)
        captions.backgroundColor = .clear
        captions.isEditable = false
        captions.textContainerInset = UIEdgeInsets(top: 0, left: 9, bottom: 0, right: 9)
        panel.contentView.addSubview(actions)
        actions.distribution = .fillEqually
        let back = UIButton(type: .system), hang = UIButton(type: .system)
        for button in [mic, speaker, back, hang] { actions.addArrangedSubview(button) }
        mic.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.call?.mute(!self.mic.isSelected)
        }, for: .touchUpInside)
        speaker.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.call?.silence(!self.speaker.isSelected)
        }, for: .touchUpInside)
        back.setImage(UIImage(systemName: "bubble.left.and.bubble.right"), for: .normal)
        back.accessibilityLabel = "回到语音对话"
        back.addAction(UIAction { [weak self] _ in self?.toggle(); open() }, for: .touchUpInside)
        hang.tintColor = .systemRed
        hang.setImage(UIImage(systemName: "phone.down.fill"), for: .normal)
        hang.accessibilityLabel = "挂断语音"
        hang.addAction(UIAction { [weak call] _ in call?.hangUp() }, for: .touchUpInside)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let result = super.hitTest(point, with: event)
        return result === self ? nil : result
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let w = min(max(0, bounds.width - 16), expanded ? 328 : 228)
        let h = expanded ? max(90, min(212, bounds.height - 16)) : 44
        let right = max(8, bounds.width - w - 8)
        let bottom = max(0, bounds.height - h - 8)
        let p = position ?? CGPoint(x: right, y: 52)
        panel.frame = CGRect(x: min(right, max(8, p.x)), y: min(bottom, max(0, p.y)), width: w, height: h)
        header.frame = CGRect(x: 10, y: 0, width: max(0, w - 20), height: 44)
        captions.frame = CGRect(x: 0, y: 44, width: w, height: max(0, h - 90))
        actions.frame = CGRect(x: 0, y: h - 46, width: w, height: 46)
        actions.isHidden = !expanded
        captions.isHidden = !expanded
    }

    @objc private func movePanel(_ pan: UIPanGestureRecognizer) {
        let offset = pan.translation(in: self)
        position = CGPoint(x: panel.frame.minX + offset.x, y: panel.frame.minY + offset.y)
        pan.setTranslation(.zero, in: self)
        setNeedsLayout()
    }

    func toggle() {
        expanded.toggle()
        refreshHeader()
        setNeedsLayout()
    }

    private func refreshHeader() {
        header.setImage(UIImage(systemName: expanded ? "chevron.up" : "waveform"), for: .normal)
        header.setTitle("  " + status + " · " + target, for: .normal)
        header.accessibilityHint = expanded ? "收起语音面板" : "展开语音面板"
    }

    func update(_ value: VoiceCall.Fields) {
        let muted = value["muted"] as? Bool == true
        let silent = value["silent"] as? Bool == true
        status = value["status"] as? String == "live" ? (muted ? "已关麦" : "通话中") : "连接中"
        if value["inAppOnly"] as? Bool == true { status += " · 仅应用内控制" }
        refreshHeader()
        mic.isSelected = muted
        speaker.isSelected = silent
        mic.accessibilityLabel = muted ? "打开麦克风" : "关闭麦克风"
        speaker.accessibilityLabel = silent ? "打开声音" : "关闭声音"
        mic.setImage(UIImage(systemName: muted ? "mic.slash.fill" : "mic.fill"), for: .normal)
        speaker.setImage(UIImage(systemName: silent ? "speaker.slash.fill" : "speaker.wave.2.fill"), for: .normal)
        let text = value["captions"] as? [String:String] ?? [:]
        let lines = [text["user"].map { "我  " + $0 }, text["assistant"].map { "Codex  " + $0 }].compactMap { $0 }
        let content = lines.isEmpty ? target + "\n挂断后，已经开始的任务会继续运行。" : lines.joined(separator: "\n")
        if captions.text != content {
            captions.text = content
            captions.scrollRangeToVisible(NSRange(location: (content as NSString).length, length: 0))
        }
    }
}
