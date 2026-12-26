import UIKit
import WebKit

/// A modal, ephemeral browser. No tunnel, Codex scripts or message handlers.
@MainActor
final class LinkViewer: UIViewController, WKNavigationDelegate {
    private let initialURL: URL
    private let web: WKWebView
    private let failure = FailureView()
    private var failedURL: URL?
    private var backObservation: NSKeyValueObservation?

    static func open(_ url: URL, from source: UIViewController) {
        guard allows(url), source.viewIfLoaded?.window != nil, source.presentedViewController == nil else { return }
        let viewer = UINavigationController(rootViewController: LinkViewer(url))
        viewer.modalPresentationStyle = .fullScreen
        source.present(viewer, animated: true)
    }

    private static func allows(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = url.host?.lowercased(), !host.isEmpty, url.user == nil, url.password == nil else { return false }
        // Both the SSH tunnel and the local HTML preview use loopback origins.
        return !host.hasPrefix("127.") && !["localhost", "localhost.", "[::1]", "::1"].contains(host)
    }

    private init(_ url: URL) {
        initialURL = url
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.allowsInlineMediaPlayback = true
        web = WKWebView(frame: .zero, configuration: config)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = initialURL.host
        view.backgroundColor = .systemBackground
        let close = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.dismiss(animated: true)
        })
        let back = UIBarButtonItem(image: UIImage(systemName: "chevron.backward"), primaryAction: UIAction { [weak self] _ in
            self?.web.goBack()
        })
        back.accessibilityLabel = "返回上一页"
        navigationItem.leftBarButtonItems = [close, back]
        backObservation = web.observe(\.canGoBack, options: [.initial, .new]) { [weak back] page, _ in
            back?.isEnabled = page.canGoBack
        }
        let label = "在 Safari 中打开"
        let safari = UIBarButtonItem(image: UIImage(systemName: "safari"), primaryAction: UIAction(title: label) { [weak self] _ in
            self?.openInBrowser()
        })
        safari.accessibilityLabel = label
        let refresh = UIBarButtonItem(systemItem: .refresh, primaryAction: UIAction { [weak self] _ in
            self?.reload()
        })
        navigationItem.rightBarButtonItems = [safari, refresh]

        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = true
        view.fill(with: web)
        view.fill(with: failure)
        reload()
    }

    private func reload() {
        failure.isHidden = true
        if let failedURL { web.load(URLRequest(url: failedURL)) }
        else if web.url == nil { web.load(URLRequest(url: initialURL)) }
        else { web.reload() }
    }

    private func openInBrowser() {
        let url = failedURL ?? web.url ?? initialURL
        guard Self.allows(url) else { return }
        UIApplication.shared.open(url, options: [:]) { [weak self] opened in
            guard !opened, let self, viewIfLoaded?.window != nil, presentedViewController == nil else { return }
            let alert = UIAlertController(title: "无法打开网页", message: "请稍后重试。", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "好", style: .default))
            present(alert, animated: true)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler respond: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == false { respond(.allow); return }
        guard let url = action.request.url, Self.allows(url) else { respond(.cancel); return }
        if action.targetFrame == nil {
            respond(.cancel)
            webView.load(action.request)
        } else { respond(.allow) }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        failedURL = nil
        failure.isHidden = true
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler respond: @escaping (WKNavigationResponsePolicy) -> Void) {
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
            respond(.cancel)
            failedURL = http.url
            failure.show("服务器返回 HTTP \(http.statusCode)") { [weak self] in self?.reload() }
        } else { respond(.allow) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        title = webView.url?.host ?? initialURL.host
    }

    private func fail(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        failedURL = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL
        failure.show(error.localizedDescription) { [weak self] in self?.reload() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        failure.show("网页进程已停止，请重新加载。") { [weak self] in self?.reload() }
    }
}
