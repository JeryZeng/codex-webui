import UIKit
import WebKit
import SafariServices

/// A dedicated reader. It shares the tunnel cookie, but has none of the
/// conversation WebView's script handlers or access to native drafts.
final class MarkdownPage: UIViewController, WKNavigationDelegate {
    private let session: WebSession
    private let file: RemoteFile
    private let source: String
    private let web: WKWebView
    private let failure = FailureView()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var page: URL { session.origin.appendingPathComponent("markdown-preview.html") }

    init(session: WebSession, file: RemoteFile, source: String) {
        self.session = session
        self.file = file
        self.source = source
        let config = WKWebViewConfiguration()
        config.websiteDataStore = session.store
        web = WKWebView(frame: .zero, configuration: config)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        web.navigationDelegate = self
        web.allowsLinkPreview = false
        web.isOpaque = false
        view.backgroundColor = .systemBackground
        view.fill(with: web)
        view.fill(with: failure)
        spinner.color = .codexBlue
        spinner.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(spinner)
        NSLayoutConstraint.activate([spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                                     spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor)])
        reload()
    }

    private func reload() {
        failure.isHidden = true
        spinner.startAnimating()
        web.load(URLRequest(url: page, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30))
    }

    private func failed() {
        spinner.stopAnimating()
        failure.show("请检查连接和 WebUI 版本，也可以切换到源码查看。",
                     title: "Markdown 预览加载失败") { [weak self] in self?.reload() }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView.url == page else { return }
        // Arguments are serialized by WebKit. Never splice file text into script or HTML.
        Task { [weak self] in
            guard let self else { return }
            let result = try? await webView.callAsyncJavaScript(
                "return window.renderMarkdownFile(source, fileURL)",
                arguments: ["source": source, "fileURL": file.url.absoluteString],
                in: nil, contentWorld: .page)
            guard result as? Bool == true else { failed(); return }
            spinner.stopAnimating()
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url == page, action.targetFrame?.isMainFrame == true, action.navigationType != .linkActivated {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
              presentedViewController == nil else { return }
        if session.owns(url) {
            let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
            func line(_ key: String) -> Int {
                Int(query?.first(where: { $0.name == key })?.value ?? "") ?? 0
            }
            guard let next = RemoteFile(url: url, session: session, start: line("start"), end: line("end")) else { return }
            let viewer = FileViewer(.remote(next), session: session)
            viewer.modalPresentationStyle = .fullScreen
            present(viewer, animated: true)
        } else if ["https", "http"].contains(url.scheme?.lowercased() ?? "") {
            present(SFSafariViewController(url: url), animated: true)
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed() }
}
