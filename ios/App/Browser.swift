import UIKit
import WebKit
import AVFoundation
import WebUITunnel
import UserNotifications
import CryptoKit

extension UIView {
    func fill(with child: UIView) {
        addSubview(child)
        child.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            child.topAnchor.constraint(equalTo: topAnchor), child.bottomAnchor.constraint(equalTo: bottomAnchor),
            child.leadingAnchor.constraint(equalTo: leadingAnchor), child.trailingAnchor.constraint(equalTo: trailingAnchor)
        ])
    }
}

final class FailureView: UIView {
    func show(_ message: String, title: String = "页面加载失败",
              button: String = "重新加载", retry: @escaping () -> Void) {
        subviews.forEach { $0.removeFromSuperview() }
        backgroundColor = .systemBackground
        var config = UIContentUnavailableConfiguration.empty()
        config.image = UIImage(systemName: "network.slash")
        config.text = title
        config.secondaryText = message
        config.button = .borderedProminent()
        config.button.title = button
        config.buttonProperties.primaryAction = UIAction { _ in retry() }
        fill(with: UIContentUnavailableView(configuration: config))
        isHidden = false
    }
}

private enum LocalDrafts {
    // Serialize writes with subsequent reads, even when SSH replaces the WebView.
    static let queue = DispatchQueue(label: "CodexMobile.drafts")

    static func access(_ key: String, at destination: Destination, value: String?) throws -> String {
        let scope = [destination.host.lowercased(), destination.port, destination.username,
                     destination.webPort, destination.fingerprint ?? "", key]
        let name = SHA256.hash(data: try JSONEncoder().encode(scope)).map { String(format: "%02x", $0) }.joined()
        let manager = FileManager.default
        var folder = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                     appropriateFor: nil, create: true).appendingPathComponent("Drafts", isDirectory: true)
        let file = folder.appendingPathComponent(name)
        guard let value else {
            return manager.fileExists(atPath: file.path) ? try String(contentsOf: file, encoding: .utf8) : ""
        }
        if value.isEmpty {
            if manager.fileExists(atPath: file.path) { try manager.removeItem(at: file) }
        } else {
            try manager.createDirectory(at: folder, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
            try Data(value.utf8).write(to: file, options: [.atomic, .completeFileProtection])
        }
        return ""
    }
}

private final class MessageHandler: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    weak var browser: Browser?
    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) { browser?.receive(message) }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        if message.name == "codexVoice" {
            guard let browser else { replyHandler(nil, "Unavailable"); return }
            Task { @MainActor in replyHandler(await browser.handleVoice(message), nil) }
            return
        }
        guard let destination = browser?.draftDestination(message),
              let body = message.body as? [String: Any], let key = body["key"] as? String,
              key.hasPrefix("thread:") || key.hasPrefix("new:"),
              key.utf8.count <= 4096, body["value"] == nil || body["value"] is String else {
            replyHandler(nil, "Invalid draft request")
            return
        }
        let value = body["value"] as? String
        LocalDrafts.queue.async {
            let result = try? LocalDrafts.access(key, at: destination, value: value)
            DispatchQueue.main.async { replyHandler(result, result == nil ? "Draft storage unavailable" : nil) }
        }
    }
}

// Install the action directly in WebKit's responder chain. Building the menu
// must not depend on a round trip to a suspended web content process.
private final class ConversationWebView: WKWebView, UIEditMenuInteractionDelegate {
    var canQuote: (() -> Bool)?
    private lazy var quickMenu = UIEditMenuInteraction(delegate: self)

    func presentSelectionMenu(_ body: [String: Any]) {
        guard canQuote?() == true, let id = body["id"] as? String, id.utf8.count <= 80,
              let x = body["x"] as? Double, let y = body["y"] as? Double else { return }
        let anchor = CGPoint(x: x, y: y)
        guard bounds.contains(anchor) else { return }
        if quickMenu.view == nil { addInteraction(quickMenu) }
        quickMenu.presentEditMenu(with: UIEditMenuConfiguration(identifier: id as NSString, sourcePoint: anchor))
    }

    func editMenuInteraction(_ interaction: UIEditMenuInteraction, menuFor configuration: UIEditMenuConfiguration,
                             suggestedActions: [UIMenuElement]) -> UIMenu? {
        guard let id = configuration.identifier as? String, let page = url, canQuote?() == true else { return nil }
        let quote = UIAction(title: "引用到输入框", image: UIImage(systemName: "text.quote")) { [weak self] _ in
            guard let self, self.url == page, self.canQuote?() == true else { return }
            self.callAsyncJavaScript("return window.codexSelection.insert(id)", arguments: ["id": id],
                                     in: nil, in: .page, completionHandler: nil)
        }
        let copy = UIAction(title: "复制", image: UIImage(systemName: "doc.on.doc")) { [weak self] _ in
            guard let self, self.url == page, self.canQuote?() == true else { return }
            self.callAsyncJavaScript("return window.codexSelection.takeCopy(id)", arguments: ["id": id],
                                     in: nil, in: .page) { [weak self] result in
                guard let self, self.url == page, self.canQuote?() == true,
                      case .success(let value) = result, let text = value as? String else { return }
                UIPasteboard.general.string = text
            }
        }
        return UIMenu(children: [quote, copy])
    }


    override func buildMenu(with builder: UIMenuBuilder) {
        defer { super.buildMenu(with: builder) }
        guard builder.system == .context, canQuote?() == true, let page = url else { return }
        let action = UIAction(title: "引用到输入框", image: UIImage(systemName: "text.quote")) { [weak self] _ in
            guard let self, self.url == page, self.canQuote?() == true else { return }
            self.evaluateJavaScript("window.codexSelection?.insertCurrent()")
        }
        let quote = UIMenu(options: .displayInline, children: [action])
        if builder.menu(for: .standardEdit) != nil {
            builder.insertSibling(quote, beforeMenu: .standardEdit)
        } else {
            builder.insertChild(quote, atStartOfMenu: .root)
        }
    }
}

final class Browser: UIViewController, WKUIDelegate, WKNavigationDelegate {
    private let session: WebSession
    private let startURL: URL
    private let home: Bool
    private let trusted: Bool
    private let web: ConversationWebView
    private var voice: VoiceCall?
    private var pendingVoice: String?
    private var overlay: VoiceOverlay?
    private var lastVoiceUpdate: VoiceCall.Fields?

    private let failure = FailureView()
    private let progress = UIProgressView(progressViewStyle: .bar)
    private var observation: NSKeyValueObservation?
    private var first = true
    private var recentAlerts = [String]()
    private(set) var activeThread: String?
    private(set) var ready = false
    private var routing: String?
    private var routeToken = UUID()
    private var routeAttempt = 0
    private var routeTask: Task<Void, Never>?
    var onReady: (() -> Void)?
    var reconnect: (() -> Void)?

    init(session: WebSession, url: URL, isHome: Bool = false) {
        self.session = session
        startURL = url
        home = isHome
        trusted = session.owns(url)
        let config = WKWebViewConfiguration()
        config.ignoresViewportScaleLimits = false
        config.websiteDataStore = trusted ? session.store : .nonPersistent()
        config.allowsInlineMediaPlayback = true
        if home && trusted {
            config.userContentController.addUserScript(Self.voiceIntent)
        }
        let handler = MessageHandler()
        if home && trusted {
            config.userContentController.addScriptMessageHandler(handler, contentWorld: .page, name: "codexVoice")
        }
        if trusted, let script = Bundle.main.url(forResource: "Bridge", withExtension: "js"),
           let source = try? String(contentsOf: script, encoding: .utf8) {
            config.userContentController.add(handler, name: "mobile")
            if home { config.userContentController.addScriptMessageHandler(handler, contentWorld: .page, name: "codexDrafts") }
            let enabled = UserDefaults.standard.bool(forKey: "completionAlerts")
            config.userContentController.addUserScript(WKUserScript(source: "window.codexMobileAlerts=\(enabled);\n" + source, injectionTime: .atDocumentStart,
                                                                    forMainFrameOnly: true))
        }
        web = ConversationWebView(frame: .zero, configuration: config)
        super.init(nibName: nil, bundle: nil)
        handler.browser = self
        if home && trusted {
            web.canQuote = { [weak self] in
                guard let self, let page = self.web.url, self.session.owns(page),
                      self.navigationController?.topViewController === self else { return false }
                return true
            }
        }
        hidesBottomBarWhenPushed = !home
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Extend the WebUI background under system controls while keeping
        // interactive content inside the current safe area and above the keyboard.
        if home {
            view.backgroundColor = UIColor { traits in
                traits.userInterfaceStyle == .dark ? UIColor(white: 24.0 / 255.0, alpha: 1) : .white
            }
        } else {
            view.backgroundColor = .systemBackground
        }
        web.uiDelegate = self
        web.navigationDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.keyboardDismissMode = .interactive
        if trusted {
            web.scrollView.bounces = false
            web.scrollView.pinchGestureRecognizer?.isEnabled = false
        }
        let bounds = view.safeAreaLayoutGuide
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let bottom = web.bottomAnchor.constraint(equalTo: bounds.bottomAnchor)
        bottom.priority = .defaultHigh
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: bounds.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: bounds.trailingAnchor),
            web.topAnchor.constraint(equalTo: bounds.topAnchor), bottom,
            web.bottomAnchor.constraint(lessThanOrEqualTo: view.keyboardLayoutGuide.topAnchor)
        ])
        progress.progressTintColor = .codexBlue
        progress.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(progress)
        NSLayoutConstraint.activate([progress.topAnchor.constraint(equalTo: web.topAnchor),
                                     progress.leadingAnchor.constraint(equalTo: web.leadingAnchor),
                                     progress.trailingAnchor.constraint(equalTo: web.trailingAnchor)])
        view.fill(with: failure)
        observation = web.observe(\.estimatedProgress, options: [.new]) { [weak self] page, _ in
            self?.progress.progress = Float(page.estimatedProgress)
            self?.progress.isHidden = page.estimatedProgress >= 1
        }
        let refresh = UIBarButtonItem(systemItem: .refresh, primaryAction: UIAction { [weak self] _ in
            self?.reload()
        })
        navigationItem.rightBarButtonItem = refresh
        if externalPage != nil {
            let label = "在 Safari 中打开"
            let safari = UIBarButtonItem(image: UIImage(systemName: "safari"), primaryAction: UIAction(title: label) { [weak self] _ in
                self?.openExternalPage()
            })
            safari.accessibilityLabel = label
            navigationItem.rightBarButtonItems = [safari, refresh]
        }
        reload()
    }

    // Read the current URL again on tap, including redirects and in-page navigation.
    private var externalPage: URL? {
        guard !home, !trusted else { return nil }
        let url = web.url ?? startURL
        guard ["http", "https"].contains(url.scheme?.lowercased()),
              let host = url.host, !host.isEmpty, host != session.origin.host,
              url.user == nil, url.password == nil else { return nil }
        return url
    }

    private func openExternalPage() {
        guard let url = externalPage else { return }
        UIApplication.shared.open(url, options: [:]) { [weak self] opened in
            guard !opened, let self, viewIfLoaded?.window != nil, presentedViewController == nil else { return }
            let alert = UIAlertController(title: "无法打开网页", message: "请稍后重试。", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "好", style: .default))
            present(alert, animated: true)
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(home, animated: animated)
        updateAlerts()
    }

    private func updateAlerts() {
        guard trusted, let url = web.url, session.owns(url) else { return }
        let enabled = UserDefaults.standard.bool(forKey: "completionAlerts")
        web.evaluateJavaScript("window.codexMobileAlerts=\(enabled)")
    }

    func open(_ target: PushDestination) {
        guard home, trusted, ready, session.tunnel.isActive,
              let page = web.url, session.owns(page), routing != target.id else { return }
        routeTask?.cancel()
        routing = target.id
        routeAttempt = 0
        tryRoute(target)
    }

    private func tryRoute(_ target: PushDestination) {
        guard routing == target.id, Push.shared.destination?.id == target.id,
              ready, UIApplication.shared.applicationState == .active,
              session.tunnel.isActive, let page = web.url, session.owns(page) else {
            routing = nil
            return
        }
        routeAttempt += 1
        let token = UUID()
        routeToken = token
        // A backgrounded WebView may still have a stale socket. Bound the wait
        // even if the original JavaScript promise never settles.
        routeTask = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(12)) } catch { return }
            self?.finishRoute(target, token: token, opened: false)
        }
        web.callAsyncJavaScript("return await window.codexMobileOpen(target)",
                                arguments: ["target": target.fields], in: nil, in: .page) { [weak self] result in
            let opened = (try? result.get()) as? Bool == true
            self?.finishRoute(target, token: token, opened: opened)
        }
    }

    private func finishRoute(_ target: PushDestination, token: UUID, opened: Bool) {
        guard routing == target.id, routeToken == token else { return }
        routeTask?.cancel()
        if opened && ready && activeThread == target.fields["threadId"] {
            routing = nil
            Push.shared.handled(target.id)
        } else if routeAttempt < 3 && ready {
            let attempt = routeAttempt
            routeToken = UUID()
            routeTask = Task { [weak self] in
                do { try await Task.sleep(for: .milliseconds(500 * attempt)) } catch { return }
                self?.tryRoute(target)
            }
        } else {
            // Keep the destination for the next foreground or reconnect event.
            routing = nil
        }
    }

    private func cancelRoute() {
        routeTask?.cancel()
        routing = nil
        ready = false
    }

    private func reload() {
        cancelRoute()
        if trusted && !session.tunnel.isActive { reconnect?(); return }
        failure.isHidden = true
        first = true
        web.load(URLRequest(url: startURL))
    }

    private func fail(_ message: String) {
        pendingVoice = nil
        if !session.tunnel.isActive { stopVoice() }
        cancelRoute()
        progress.isHidden = true
        failure.show(message) { [weak self] in self?.reload() }
    }

    private func presentViewer(_ viewer: FileViewer) {
        guard navigationController?.topViewController === self, viewIfLoaded?.window != nil,
              presentedViewController == nil else { return }
        viewer.modalPresentationStyle = .fullScreen
        present(viewer, animated: true)
    }

    private func route(_ url: URL) {
        guard navigationController?.topViewController === self, let nav = navigationController else { return }
        if session.owns(url) {
            if url.path == "/" || url.path == "/index.html" || url.path.isEmpty {
                nav.popToRootViewController(animated: true)
                return
            }
            guard trusted else { return }
            if let file = RemoteFile(url: url, session: session) {
                presentViewer(FileViewer(.remote(file), session: session))
                return
            }
            guard url.path == "/settings" || url.path.hasPrefix("/settings/") else { return }
        } else if !["http", "https"].contains(url.scheme) { return }
        let next = Browser(session: session, url: url)
        next.reconnect = reconnect
        nav.pushViewController(next, animated: true)
    }

    fileprivate func draftDestination(_ message: WKScriptMessage) -> Destination? {
        guard home, trusted, message.frameInfo.isMainFrame, message.webView === web,
              let page = message.frameInfo.request.url, session.owns(page), page.path == "/" else { return nil }
        return session.destination
    }

    fileprivate func receive(_ message: WKScriptMessage) {
        guard trusted, message.frameInfo.isMainFrame, message.webView === web,
              let page = message.frameInfo.request.url, session.owns(page),
              let body = message.body as? [String: Any], let kind = body["kind"] as? String else { return }
        if home, kind == "selectionMenu", page.path == "/" {
            web.presentSelectionMenu(body)
            return
        }
        if home, kind == "active" || kind == "ready" || kind == "offline" {
            activeThread = body["threadId"] as? String
            if kind == "offline" { cancelRoute() }
            if kind == "ready" { ready = true; onReady?() }
            return
        }
        if kind == "home" { route(session.origin); return }
        if kind == "completion", home, session.tunnel.isActive, !Push.shared.registered,
           UserDefaults.standard.bool(forKey: "completionAlerts"),
           let tag = body["tag"] as? String, tag.hasPrefix("codex-turn-"),
           tag.utf8.count <= 107, !recentAlerts.contains(tag) {
            let prefs = Push.shared.preferences
            let status = body["status"] as? String
            guard status == "failed" ? prefs.failed : (status == "interrupted" ? prefs.interrupted : prefs.completed) else { return }
            recentAlerts.append(tag)
            if recentAlerts.count > 64 { recentAlerts.removeFirst() }
            let content = UNMutableNotificationContent()
            if let thread = body["threadId"] as? String {
                content.categoryIdentifier = PushDestination.category
                content.userInfo = ["threadId": thread, "event": status ?? "completed", "turnId": String(tag.dropFirst("codex-turn-".count))]
            }
            content.title = "Codex Mobile"
            content.body = "有一项任务已结束。"
            content.sound = .default
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: tag, content: content, trigger: nil))
            return
        }
        if kind == "inlineImage", home, page.path == "/", let data = body["base64"] as? String,
           !data.isEmpty, data.utf8.count <= 34_952_536 {
            presentViewer(FileViewer(.inlineImage(data), session: session))
            return
        }
        guard let address = body["url"] as? String, let url = URL(string: address), session.owns(url) else { return }
        if kind == "file", let file = RemoteFile(url: url, session: session,
            start: body["start"] as? Int ?? 0, end: body["end"] as? Int ?? 0) {
            presentViewer(FileViewer(.remote(file), session: session))
        } else if kind == "page" { route(url) }
    }

    // Keep the one-use gesture in an isolated world, out of reach of page scripts.
    private static let voiceIntent = WKUserScript(source: """
        (() => {
          let until = 0;
          document.addEventListener('click', event => {
            if (event.isTrusted && event.target.closest?.('#voicePanel #voiceStart'))
              until = performance.now() + 60000;
          }, true);
          window.consumeVoiceIntent = () => {
            const requested = performance.now() < until;
            until = 0;
            return requested && !!document.querySelector('#voicePanel[data-state="connecting"]:not([hidden])');
          };
        })();
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient)

    private func consumeVoiceIntent(_ frame: WKFrameInfo) async -> Bool {
        await withCheckedContinuation { continuation in
            web.evaluateJavaScript("window.consumeVoiceIntent()", in: frame, in: .defaultClient) { result in
                continuation.resume(returning: (try? result.get() as? Bool) == true)
            }
        }
    }

    func stopVoice() {
        pendingVoice = nil
        voice?.stop()
        voice = nil
    }

    override func didMove(toParent parent: UIViewController?) {
        super.didMove(toParent: parent)
        if parent == nil { stopVoice() }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        // An environment switch reloads the document, not the native call.
        pendingVoice = nil
    }

    private func voiceUpdate(_ snapshot: VoiceCall.Fields) {
        let ended = snapshot["status"] as? String == "ended"
        if ended {
            overlay?.removeFromSuperview()
            overlay = nil
            voice = nil
        } else {
            overlay?.update(snapshot)
            if lastVoiceUpdate != nil { return }
        }
        // Keep captions and call controls native, even when browsing a different server.
        let value = snapshot.filter { ["id", "status", "error"].contains($0.key) }
        lastVoiceUpdate = value
        guard UIApplication.shared.applicationState == .active,
              let page = web.url, session.owns(page), page.path == "/" else { return }
        web.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('codex-voice', {detail: state}))",
                                arguments: ["state":value], in: nil, in: .page, completionHandler: nil)
    }

    fileprivate func handleVoice(_ message: WKScriptMessage) async -> Any {
        guard draftDestination(message) != nil, let page = web.url, session.owns(page), page.path == "/",
              let body = message.body as? VoiceCall.Fields, let action = body["action"] as? String else { return false }
        if action == "sync" { return lastVoiceUpdate ?? [:] }
        guard let id = body["id"] as? String, UUID(uuidString: id) != nil else { return false }
        if action == "stop" {
            if voice?.id == id || pendingVoice == id { stopVoice() }
            return true
        }
        if action == "toggle", voice?.id == id {
            overlay?.toggle()
            return true
        }
        guard action == "start" else { return false }
        let runtime = URLComponents(url: page, resolvingAgainstBaseURL: false)?.queryItems?
            .first(where: { $0.name == "runtime" })?.value ?? "wsl"
        guard voice == nil, pendingVoice == nil, body["runtime"] as? String == runtime,
              ["wsl", "windows"].contains(runtime) || runtime.range(of: "^r[0-9a-f]{20}$", options: .regularExpression) != nil,
              let thread = body["threadId"] as? String, !thread.isEmpty, thread.count <= 256,
              let label = body["target"] as? String,
              let settings = body["settings"] as? VoiceCall.Fields, JSONSerialization.isValidJSONObject(settings)
        else { return false }
        pendingVoice = id
        let requested = await consumeVoiceIntent(message.frameInfo)
        guard pendingVoice == id else { return false }
        pendingVoice = nil
        guard requested, web.url == page, web.window != nil, navigationController?.topViewController === self,
              UIApplication.shared.applicationState == .active, session.tunnel.isActive else { return false }
        lastVoiceUpdate = nil
        let route = (runtime == "wsl" ? "" : (runtime == "windows" ? "win" : runtime) + "_") + thread
        // The legacy label also contains the permission level. Keep that out of system UI.
        let parts = label.components(separatedBy: " · ")
        let fallback = parts.count >= 3 ? parts.dropLast().joined(separator: " · ") : "Codex"
        let name = (body["callTitle"] as? String ?? fallback).split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        let call = VoiceCall(id: id, thread: thread, displayName: name.isEmpty ? "Codex" : String(name.prefix(96))) { [weak self] in self?.voiceUpdate($0) }
        voice = call
        overlay = VoiceOverlay(host: tabBarController?.view ?? view, call: call, target: String(label.prefix(200))) { [weak self] in
            guard let self else { return }
            self.tabBarController?.selectedIndex = 0
            self.navigationController?.popToRootViewController(animated: false)
            guard let page = self.web.url, self.session.owns(page), page.path == "/" else { return }
            self.web.callAsyncJavaScript("return await window.codexMobileOpen({threadId,voice:true})",
                                         arguments: ["threadId": route], in: nil, in: .page, completionHandler: nil)
        }
        call.publish()
        Task { await call.start(session: session, runtime: runtime, settings: settings) }
        return true
    }

    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        guard type == .microphone, home, trusted, webView === web, frame.isMainFrame,
              origin.protocol == session.origin.scheme, origin.host == session.origin.host,
              origin.port == session.origin.port, let url = frame.request.url,
              session.owns(url), url.path == "/" else { return .prompt }

        func stillOnHome() -> Bool {
            guard let page = web.url else { return false }
            return session.tunnel.isActive && session.owns(page) && page.path == "/" &&
                web.window != nil && navigationController?.topViewController === self
        }
        guard stillOnHome() else { return .deny }
        guard await consumeVoiceIntent(frame) else { return .prompt }
        guard await AVCaptureDevice.requestAccess(for: .audio), stillOnHome() else { return .deny }
        return .grant
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler respond: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { respond(.cancel); return }
        if action.targetFrame?.isMainFrame == false { respond(.allow); return }
        if action.targetFrame == nil { respond(.cancel); route(url); return }
        if first && url == startURL {
            first = false
            respond(.allow)
            return
        }
        let anchor = url.fragment != nil && url.absoluteString.split(separator: "#").first ==
            web.url?.absoluteString.split(separator: "#").first
        if anchor || action.navigationType == .reload { respond(.allow); return }
        if session.owns(url) || trusted || action.navigationType == .linkActivated {
            respond(.cancel)
            route(url)
            return
        }
        respond(["http", "https"].contains(url.scheme) ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler respond: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, let http = response.response as? HTTPURLResponse else { respond(.allow); return }
        if http.statusCode >= 400 {
            respond(.cancel)
            fail("服务器返回 HTTP \(http.statusCode)")
        } else if trusted, let url = http.url, !session.owns(url) {
            respond(.cancel)
            route(url)
        } else { respond(.allow) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if trusted { webView.scrollView.pinchGestureRecognizer?.isEnabled = false }
        updateAlerts()
        title = trusted ? "Codex" : webView.title
        progress.isHidden = true
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail(error.localizedDescription) }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail(error.localizedDescription) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail("网页进程已停止，请重新加载。") }
}
