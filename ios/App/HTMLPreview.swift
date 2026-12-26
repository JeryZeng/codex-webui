import Network
import WebKit
import UniformTypeIdentifiers

// Each preview has a distinct origin, resource capability and ephemeral data store.
// It never receives the WebUI session cookie or a native message handler.
@MainActor
final class HTMLPreview: NSObject, WKNavigationDelegate {
    let view = UIView()
    var openLink: ((URL) -> Void)?
    private let web: WKWebView
    private let failure = FailureView()
    private let session: WebSession
    private let file: RemoteFile
    private let source: String
    private var listener: NWListener?
    private var clients = [ObjectIdentifier: NWConnection]()
    private var jobs = [ObjectIdentifier: Task<Void, Never>]()
    private let token = UUID().uuidString
    private var base: URL?

    init(session: WebSession, file: RemoteFile, source: String) {
        self.session = session
        self.file = file
        self.source = source
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.navigationDelegate = self
        view.fill(with: web)
        view.fill(with: failure)
    }

    deinit {
        listener?.cancel()
        clients.values.forEach { $0.cancel() }
        jobs.values.forEach { $0.cancel() }
    }

    func stop() {
        web.stopLoading()
        listener?.stateUpdateHandler = nil
        listener?.cancel()
        listener = nil
        clients.values.forEach { $0.cancel() }
        clients.removeAll()
        jobs.values.forEach { $0.cancel() }
        jobs.removeAll()
    }

    func start() {
        stop()
        failure.isHidden = true
        let tcp = NWParameters.tcp
        tcp.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        do {
            let server = try NWListener(using: tcp)
            listener = server
            server.stateUpdateHandler = { [weak self, weak server] state in
                MainActor.assumeIsolated {
                    guard let self, let server, self.listener === server else { return }
                    switch state {
                    case .ready:
                        guard let port = server.port,
                              let base = URL(string: "http://127.0.0.1:\(port.rawValue)/\(self.token)/") else { return }
                        self.base = base
                        self.web.load(URLRequest(url: base.appendingPathComponent(self.file.name)))
                    case .failed(let error): self.fail(error)
                    default: break
                    }
                }
            }
            server.newConnectionHandler = { [weak self] client in
                MainActor.assumeIsolated {
                    guard let self, self.clients.count < 32 else { client.cancel(); return }
                    self.clients[ObjectIdentifier(client)] = client
                    client.start(queue: .main)
                    self.receive(client, previous: Data())
                    DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self, weak client] in
                        if let client { self?.finish(client) }
                    }
                }
            }
            server.start(queue: .main)
        } catch { fail(error) }
    }

    private func fail(_ error: Error) {
        failure.show(error.localizedDescription, title: "HTML 预览失败") { [weak self] in self?.start() }
    }

    private func finish(_ client: NWConnection) {
        let key = ObjectIdentifier(client)
        jobs.removeValue(forKey: key)?.cancel()
        clients.removeValue(forKey: key)?.cancel()
    }

    private func receive(_ client: NWConnection, previous: Data) {
        client.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] bytes, _, done, error in
            MainActor.assumeIsolated {
                guard let self else { client.cancel(); return }
                guard let bytes, error == nil, previous.count + bytes.count <= 16384 else { self.finish(client); return }
                let data = previous + bytes
                guard data.range(of: Data([13, 10, 13, 10])) != nil else {
                    if done { self.finish(client) } else { self.receive(client, previous: data) }
                    return
                }
                let request = String(decoding: data, as: UTF8.self).components(separatedBy: "\r\n")
                let fields = request[0].split(separator: " ")
                guard fields.count == 3, fields[0] == "GET", let port = self.base?.port,
                      request.contains(where: { $0.lowercased() == "host: 127.0.0.1:\(port)" }),
                      let path = URLComponents(string: String(fields[1]))?.path, self.permitted(path)
                else { self.reply(client, status: 403); return }
                let resource = String(path.dropFirst(self.token.count + 2))
                if resource == self.file.name {
                    self.reply(client, type: "text/html; charset=utf-8", data: Data(self.source.utf8))
                    return
                }
                self.asset(client, resource: resource)
            }
        }
    }

    private func permitted(_ path: String) -> Bool {
        path.hasPrefix("/\(token)/") && !path.contains("\\") &&
            !path.split(separator: "/").contains(where: { $0.hasPrefix(".") })
    }

    private func asset(_ client: NWConnection, resource: String) {
        var url = URLComponents(url: file.url, resolvingAgainstBaseURL: false)
        url?.path = "/api/files/preview-asset"
        var items = url?.queryItems?.filter { ["path", "cwd"].contains($0.name) } ?? []
        items.append(URLQueryItem(name: "asset", value: resource))
        url?.queryItems = items
        guard let url = url?.url else { reply(client, status: 400); return }
        let ext = (resource as NSString).pathExtension.lowercased()
        let types = ["js": "text/javascript", "mjs": "text/javascript", "css": "text/css",
                     "wasm": "application/wasm", "json": "application/json", "svg": "image/svg+xml"]
        let mime = types[ext] ?? UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        jobs[ObjectIdentifier(client)] = Task { [weak self, session] in
            do {
                let (bytes, response) = try await session.http.data(for: session.request(url))
                guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.fileDoesNotExist) }
                if !Task.isCancelled { self?.reply(client, type: mime, data: bytes) }
            } catch { self?.reply(client, status: 404) }
        }
    }

    private func reply(_ client: NWConnection, status: Int = 200, type: String = "text/plain", data: Data = Data()) {
        let policy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; " +
            "base-uri 'none'; form-action 'none'; worker-src 'none'; frame-ancestors 'none'"
        let headers = [
            "HTTP/1.1 \(status) \(status == 200 ? "OK" : "Unavailable")",
            "Content-Length: \(data.count)", "Content-Type: \(type)", "Cache-Control: no-store",
            "Content-Security-Policy: \(policy)", "Referrer-Policy: no-referrer",
            "X-Content-Type-Options: nosniff", "Connection: close", "", ""
        ].joined(separator: "\r\n")
        client.send(content: Data(headers.utf8) + data, completion: .contentProcessed { [weak self] _ in
            MainActor.assumeIsolated {
                self?.finish(client)
            }
        })
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler respond: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
           let url = action.request.url, url.host != base?.host {
            respond(.cancel)
            openLink?(url)
            return
        }
        guard let url = action.request.url, let base, url.scheme == base.scheme,
              url.host == base.host, url.port == base.port, permitted(url.path)
        else { respond(.cancel); return }
        respond(.allow)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { fail(error) }
    }
}
