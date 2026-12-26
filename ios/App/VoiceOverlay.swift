import UIKit

/// The transparent area passes touches to WebKit, including sidebar swipes.
@MainActor
final class VoiceOverlay: UIView {
    private let card = UIView()
    private let subtitles = VoiceSubtitles()
    private let panel = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
    private let header = UIButton(type: .custom)
    private let badge = UIImageView()
    private let title = UILabel()
    private let subtitle = UILabel()
    private let chevron = UIImageView()
    private let captions = UITextView()
    private let actions = UIStackView()
    private let mic = UIButton(type: .system)
    private let quickMic = UIButton(type: .system)
    private let quickHang = UIButton(type: .system)
    private let speaker = UIButton(type: .system)
    private let spectrum = VoiceSpectrum()
    private var position: CGPoint?
    private var dockedAtBottom = false
    private var expanded = false
    private weak var call: VoiceCall?
    private var startedAt: TimeInterval?
    private var clock: Timer?
    private var muted = false
    private var silent = false
    private var live = false
    private var appOnly = false
    private let environment: String
    private var lastText = [String:String]()

    init(host: UIView, call: VoiceCall, target: String, open: @escaping () -> Void) {
        self.call = call
        let parts = target.components(separatedBy: " · ")
        let name = parts.count > 2 ? parts[parts.count - 2] : target
        environment = parts.count > 2 ? parts.dropLast(2).joined(separator: " · ") : "Codex"
        super.init(frame: .zero)
        spectrum.call = call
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
        addSubview(card)
        addSubview(subtitles)
        subtitles.isUserInteractionEnabled = false
        subtitles.clipsToBounds = true
        card.layer.shadowColor = UIColor.black.cgColor
        card.layer.shadowOpacity = 0.2
        card.layer.shadowRadius = 14
        card.layer.shadowOffset = CGSize(width: 0, height: 5)
        card.addSubview(panel)
        panel.clipsToBounds = true
        panel.layer.cornerCurve = .continuous
        panel.layer.borderWidth = 0.5
        panel.layer.borderColor = UIColor.systemGray.withAlphaComponent(0.28).cgColor
        for view in [header, quickMic, quickHang, captions, actions] { panel.contentView.addSubview(view) }
        panel.contentView.insertSubview(spectrum, at: 0)
        for view in [badge, title, subtitle, chevron] { header.addSubview(view) }
        badge.backgroundColor = .systemBlue.withAlphaComponent(0.12)
        badge.tintColor = .codexBlue
        badge.contentMode = .center
        badge.layer.cornerRadius = 18
        badge.image = symbol("waveform", 18)
        title.font = .systemFont(ofSize: 15, weight: .semibold)
        title.text = name
        subtitle.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        subtitle.textColor = .secondaryLabel
        chevron.tintColor = .tertiaryLabel
        chevron.contentMode = .center
        header.addAction(UIAction { [weak self] _ in self?.toggle() }, for: .touchUpInside)
        header.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(movePanel)))
        captions.backgroundColor = .secondarySystemFill.withAlphaComponent(0.09)
        captions.layer.cornerRadius = 15
        captions.layer.cornerCurve = .continuous
        captions.isEditable = false
        captions.textContainerInset = UIEdgeInsets(top: 10, left: 7, bottom: 10, right: 7)
        actions.distribution = .fillEqually
        actions.spacing = 7
        let back = UIButton(type: .system), hang = UIButton(type: .system)
        for button in [mic, speaker, back, hang] { actions.addArrangedSubview(button) }
        for button in [mic, quickMic] {
            button.addAction(UIAction { [weak self] _ in
                guard let self else { return }
                self.call?.mute(!self.muted)
            }, for: .touchUpInside)
        }
        speaker.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.call?.silence(!self.silent)
        }, for: .touchUpInside)
        style(back, "arrow.uturn.backward", "回对话", .codexBlue)
        back.accessibilityLabel = "回到语音对话"
        back.addAction(UIAction { [weak self] _ in self?.toggle(); open() }, for: .touchUpInside)
        style(hang, "phone.down.fill", "挂断", .systemRed, solid: true)
        var end = UIButton.Configuration.filled()
        end.image = symbol("phone.down.fill", 18)
        end.baseBackgroundColor = .systemRed
        end.baseForegroundColor = .white
        end.cornerStyle = .capsule
        end.contentInsets = .zero
        quickHang.configuration = end
        quickHang.accessibilityLabel = "挂断"
        quickHang.accessibilityIdentifier = "voice.compact.hangup"
        for button in [hang, quickHang] {
            button.addAction(UIAction { [weak call] _ in call?.hangUp() }, for: .touchUpInside)
        }
        quickMic.accessibilityIdentifier = "voice.compact.microphone"
        refreshControls()
        refreshHeader()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func symbol(_ name: String, _ size: CGFloat) -> UIImage? {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: .semibold))
    }

    private func style(_ button: UIButton, _ icon: String, _ label: String, _ color: UIColor, solid: Bool = false) {
        var config = UIButton.Configuration.plain()
        config.image = symbol(icon, 17)
        config.imagePlacement = .top
        config.imagePadding = 4
        config.contentInsets = .zero
        config.background.cornerRadius = 15
        config.background.backgroundColor = solid ? color : color.withAlphaComponent(0.10)
        config.baseForegroundColor = solid ? .white : color
        config.attributedTitle = AttributedString(label, attributes: AttributeContainer().font(.systemFont(ofSize: 12, weight: .medium)))
        button.configuration = config
    }

    private func refreshControls() {
        let icon = muted ? "mic.slash.fill" : "mic.fill"
        let command = muted ? "取消静音" : "静音"
        style(mic, icon, command, muted ? .systemOrange : .label)
        style(speaker, silent ? "speaker.slash.fill" : "speaker.wave.2.fill",
              silent ? "开声音" : "关声音", silent ? .systemOrange : .label)
        var compact = UIButton.Configuration.tinted()
        compact.image = symbol(icon, 18)
        compact.contentInsets = .zero
        compact.cornerStyle = .capsule
        compact.baseForegroundColor = muted ? .systemOrange : .codexBlue
        quickMic.configuration = compact
        quickMic.accessibilityLabel = "麦克风" + command
        quickMic.accessibilityValue = muted ? "已静音" : "已开启"
        mic.accessibilityLabel = quickMic.accessibilityLabel
        speaker.accessibilityLabel = silent ? "打开播放声音" : "关闭播放声音"
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        clock?.invalidate()
        clock = nil
        if window != nil {
            clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.refreshHeader() }
            }
        }
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let result = super.hitTest(point, with: event)
        return result === self ? nil : result
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let w = min(max(0, bounds.width - 20), expanded ? 336 : 292)
        let h = expanded ? min(236, max(116, bounds.height - 20)) : 58
        let controlY = max(58, h - 64)
        let dx = max(0, bounds.width - w - 20)
        let track = expanded ? 0 : subtitles.display(width: w, available: max(0, bounds.height - h - 27))
        subtitles.isHidden = track == 0
        let dy = max(0, bounds.height - h - 20 - (track > 0 ? track + 7 : 0))
        let x = 10 + dx * (position?.x ?? 1)
        let y = 10 + (dockedAtBottom ? dy : min(position?.y ?? 44, dy))
        card.frame = CGRect(x: x, y: y, width: w, height: h)
        subtitles.frame = CGRect(x: x, y: card.frame.maxY + 7, width: w, height: track)
        panel.frame = card.bounds
        panel.layer.cornerRadius = expanded ? 26 : 25
        card.layer.shadowPath = UIBezierPath(roundedRect: card.bounds, cornerRadius: panel.layer.cornerRadius).cgPath
        let inset: CGFloat = expanded ? 0 : 54
        let headerWidth = max(0, w - 2 * inset)
        header.frame = CGRect(x: inset, y: 0, width: headerWidth, height: 58)
        badge.isHidden = !expanded
        badge.frame = CGRect(x: 11, y: 11, width: 36, height: 36)
        let textX: CGFloat = expanded ? 56 : 6
        title.frame = CGRect(x: textX, y: 9, width: max(0, headerWidth - textX - 28), height: 21)
        subtitle.frame = CGRect(x: textX, y: 30, width: title.frame.width, height: 18)
        chevron.frame = CGRect(x: headerWidth - 28, y: 0, width: 24, height: 58)
        quickMic.frame = CGRect(x: 7, y: 7, width: 44, height: 44)
        quickHang.frame = CGRect(x: w - 51, y: 7, width: 44, height: 44)
        quickMic.isHidden = expanded
        quickHang.isHidden = expanded
        captions.frame = CGRect(x: 12, y: 59, width: max(0, w - 24), height: max(0, controlY - 67))
        actions.frame = CGRect(x: 12, y: controlY, width: max(0, w - 24), height: min(56, h - controlY - 4))
        actions.isHidden = !expanded
        captions.isHidden = !expanded || h < 185
        // Paint behind the controls without reserving any layout space.
        let depth: CGFloat = expanded ? 60 : 40
        spectrum.frame = CGRect(x: 8, y: h - depth, width: max(0, w - 16), height: depth)
    }

    @objc private func movePanel(_ pan: UIPanGestureRecognizer) {
        dockedAtBottom = false
        let offset = pan.translation(in: self)
        let dx = max(1, bounds.width - card.bounds.width - 20)
        let dy = max(1, bounds.height - card.bounds.height - 20 - (subtitles.isHidden ? 0 : subtitles.bounds.height + 7))
        position = CGPoint(x: min(1, max(0, (card.frame.minX + offset.x - 10) / dx)),
                           y: min(dy, max(0, card.frame.minY + offset.y - 10)))
        pan.setTranslation(.zero, in: self)
        setNeedsLayout()
        if pan.state == .ended || pan.state == .cancelled {
            layoutIfNeeded()
            snapToEdge()
        }
    }

    func snapToEdge() {
        let dx = max(0, bounds.width - card.bounds.width - 20)
        let dy = max(0, bounds.height - card.bounds.height - 20 - (subtitles.isHidden ? 0 : subtitles.bounds.height + 7))
        let x = min(dx, max(0, card.frame.minX - 10))
        let y = min(dy, max(0, card.frame.minY - 10))
        // Compare actual gaps in points. Keep bottom docking as the keyboard
        // and captions change the available height.
        let vertical = dy > 0 && (dx == 0 || min(y, dy - y) <= min(x, dx - x))
        dockedAtBottom = vertical && y > dy / 2
        if vertical {
            position = CGPoint(x: dx > 0 ? x / dx : position?.x ?? 0.5, y: 0)
        } else {
            position = CGPoint(x: x < dx / 2 ? 0 : 1, y: y)
        }
        setNeedsLayout()
        UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.24, delay: 0,
                       options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction]) {
            self.layoutIfNeeded()
        }
    }

    func toggle() {
        expanded.toggle()
        refreshHeader()
        setNeedsLayout()
        UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.22, delay: 0,
                       options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]) {
            self.layoutIfNeeded()
        }
    }

    private func refreshHeader() {
        let seconds = Int(ProcessInfo.processInfo.systemUptime - (startedAt ?? ProcessInfo.processInfo.systemUptime))
        let time = String(format: "%02d:%02d", seconds / 60, seconds % 60)
        let status = !live ? "连接中" : (muted ? "已关麦 " : "") + time
        let mode = appOnly ? "仅应用内控制" : ""
        subtitle.text = [status, environment, expanded ? mode : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        chevron.image = symbol(expanded ? "chevron.up" : "chevron.down", 11)
        header.accessibilityLabel = [title.text, subtitle.text].compactMap { $0 }.joined(separator: "，")
        header.accessibilityHint = expanded ? "收起语音面板" : "展开语音面板"
    }

    func update(_ value: VoiceCall.Fields) {
        let wasLive = live
        live = value["status"] as? String == "live"
        if live && startedAt == nil { startedAt = ProcessInfo.processInfo.systemUptime }
        appOnly = value["inAppOnly"] as? Bool == true
        let previousMute = muted, previousSilent = silent
        muted = value["muted"] as? Bool == true
        silent = value["silent"] as? Bool == true
        if previousMute != muted || previousSilent != silent { refreshControls() }
        if previousMute != muted || wasLive != live { setNeedsLayout() }
        refreshHeader()
        spectrum.update(input: live && !muted, output: live && !silent)
        if let lines = value["lines"] as? [VoiceLine], lines != subtitles.lines {
            subtitles.lines = lines
            setNeedsLayout()
        }
        let text = value["captions"] as? [String:String] ?? [:]
        guard text != lastText || wasLive != live || previousMute != muted || captions.text.isEmpty else { return }
        lastText = text
        let content = NSMutableAttributedString()
        for (role, label) in [("user", "我"), ("assistant", "Codex")] {
            guard let line = text[role], !line.isEmpty else { continue }
            if content.length > 0 { content.append(NSAttributedString(string: "\n\n")) }
            content.append(NSAttributedString(string: label + "  ", attributes: [
                .font: UIFont.systemFont(ofSize: 13, weight: .semibold),
                .foregroundColor: role == "user" ? UIColor.secondaryLabel : UIColor.codexBlue]))
            content.append(NSAttributedString(string: line, attributes: [
                .font: UIFont.systemFont(ofSize: 15), .foregroundColor: UIColor.label]))
        }
        if content.length == 0 {
            let hint = muted ? "麦克风已关闭" : (live ? "正在聆听…" : "正在连接语音…")
            content.append(NSAttributedString(string: hint, attributes: [
                .font: UIFont.systemFont(ofSize: 15), .foregroundColor: UIColor.secondaryLabel]))
        }
        captions.attributedText = content
        captions.scrollRangeToVisible(NSRange(location: content.length, length: 0))
    }
}
