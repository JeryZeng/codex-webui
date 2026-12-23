import Foundation
import Security
import WebKit
import WebUITunnel

enum KeyStore {
    private static let service = (Bundle.main.bundleIdentifier ?? "CodexMobile") + ".ssh"

    private static func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    static func read(_ account: String) throws -> Data? {
        var request = query(account)
        request[kSecReturnData as String] = true
        var value: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = value as? Data else { throw keyError(status) }
        return bytes
    }

    static func write(_ key: Data, to account: String) throws {
        var request = query(account)
        let data = [kSecValueData as String: key]
        var status = SecItemUpdate(request as CFDictionary, data as CFDictionary)
        if status == errSecItemNotFound {
            request[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            request[kSecValueData as String] = key
            status = SecItemAdd(request as CFDictionary, nil)
        }
        if status != errSecSuccess { throw keyError(status) }
    }

    static func removePending() throws {
        let status = SecItemDelete(query("next") as CFDictionary)
        if status != errSecSuccess && status != errSecItemNotFound { throw keyError(status) }
    }

    private static func keyError(_ status: OSStatus) -> NSError {
        NSError(domain: NSOSStatusErrorDomain, code: Int(status),
                userInfo: [NSLocalizedDescriptionKey: "无法访问系统钥匙串，请解锁设备后重试。"])
    }
}

final class WebSession: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private(set) var apns = false
    let tunnel: Tunnel
    let destination: Destination
    let store = WKWebsiteDataStore.nonPersistent()
    private(set) lazy var http: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForRequest = 18
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    init(_ tunnel: Tunnel, destination: Destination) {
        self.tunnel = tunnel
        self.destination = destination
    }

    var origin: URL { tunnel.origin }
    func owns(_ url: URL) -> Bool {
        url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port &&
        url.user == nil && url.password == nil
    }

    func request(_ url: URL) throws -> URLRequest {
        guard owns(url), tunnel.isActive else { throw TunnelError.disconnected }
        var request = URLRequest(url: url)
        request.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: [tunnel.cookie])
        return request
    }

    // Never send our loopback capability to a redirect target.
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }

    func check() async throws -> Bool {
        struct Health: Decodable { let ok, codex: Bool; let apns: Bool? }
        var probe = try request(origin.appendingPathComponent("api/health"))
        probe.timeoutInterval = 8
        let (data, response) = try await http.data(for: probe)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let health = try? JSONDecoder().decode(Health.self, from: data), health.ok
        else { throw TunnelError.unavailable }
        apns = health.apns == true
        return health.codex
    }

    func close() {
        tunnel.close()
        http.invalidateAndCancel()
    }
}

@MainActor
final class Connection: ObservableObject {
    @Published var draft: Destination
    @Published private(set) var publicKey = ""
    @Published private(set) var rotating = false
    @Published private(set) var session: WebSession?
    @Published private(set) var busy = false
    @Published private(set) var message = ""
    @Published private(set) var issue: String?
    @Published var verifyPin: String?
    @Published var pinChanged = false
    private var verifiedDraft: Destination?
    private var saved: Destination?
    private var work: Task<Void, Never>?
    private var generation = UUID()
    private var retryCount = 0
    private var reconnect = false
    private var offline = false
    var didConnect: ((WebSession) -> Void)?
    var showSettings: (() -> Void)?
    var disconnected: ((String) -> Void)?

    init() {
        if let data = UserDefaults.standard.data(forKey: "destination") {
            saved = try? JSONDecoder().decode(Destination.self, from: data)
        }
        draft = saved ?? Destination()
        loadIdentity()
    }

    var configured: Bool { saved != nil }
    var savedFingerprint: String? {
        guard draft.host == saved?.host, draft.port == saved?.port else { return nil }
        return saved?.fingerprint
    }

    func loadIdentity() {
        do {
            if try KeyStore.read("current") == nil {
                try KeyStore.write(DeviceKey.generate(), to: "current")
            }
            rotating = try KeyStore.read("next") != nil
            guard let bytes = try KeyStore.read(rotating ? "next" : "current") else { return }
            publicKey = try DeviceKey.publicKey(bytes)
            issue = nil
        } catch { issue = error.localizedDescription }
    }

    func rotate() {
        do {
            if rotating { try KeyStore.removePending() }
            else { try KeyStore.write(DeviceKey.generate(), to: "next") }
            loadIdentity()
        } catch { issue = error.localizedDescription }
    }

    func approve(_ pin: String) {
        guard var config = verifiedDraft else { return }
        config.fingerprint = pin
        verifiedDraft = nil
        verifyPin = nil
        start(config, automatic: false)
    }

    func connect() {
        var config = draft
        config.host = config.host.trimmingCharacters(in: .whitespacesAndNewlines)
        config.username = config.username.trimmingCharacters(in: .whitespacesAndNewlines)
        config.fingerprint = config.host == saved?.host && config.port == saved?.port ? saved?.fingerprint : nil
        retryCount = 0
        start(config, automatic: false)
    }

    func disconnect() {
        generation = UUID()
        work?.cancel()
        work = nil
        reconnect = false
        busy = false
        session?.close()
        session = nil
        issue = nil
        message = "已断开"
        disconnected?("已断开连接")
    }

    func resume() {
        guard !busy, !offline, let saved, reconnect else { return }
        guard let current = session else { start(saved, automatic: true); return }
        Task {
            do {
                let ready = try await current.check()
                if session === current {
                    message = ready ? "已连接" : "WebUI 已连接，等待 Codex"
                    if !Push.shared.registered { Push.shared.synchronize() }
                }
            } catch {
                guard session === current, !busy else { return }
                start(saved, automatic: true)
            }
        }
    }

    func network(available: Bool) {
        let restored = offline && available
        offline = !available
        if restored { retryCount = 0; resume() }
    }

    func launch() {
        if let saved { start(saved, automatic: true) }
    }

    private func start(_ config: Destination, automatic: Bool) {
        guard !busy else { return }
        do { try config.validate() } catch { issue = error.localizedDescription; return }
        work?.cancel()
        let id = UUID()
        generation = id
        issue = nil
        message = "正在连接 SSH…"
        busy = true
        let useNext = rotating && !automatic
        work = Task {
            var incoming: WebSession?
            defer {
                incoming?.close()
                if generation == id { busy = false }
            }
            do {
                guard let key = try KeyStore.read(useNext ? "next" : "current") else {
                    throw TunnelError.rejected
                }
                let tunnel = try await Tunnel.connect(to: config, secret: key)
                let web = WebSession(tunnel, destination: config)
                incoming = web
                guard generation == id else { return }
                message = "正在检查 WebUI…"
                let ready = try await web.check()
                await web.store.httpCookieStore.setCookie(tunnel.cookie)
                guard generation == id else { return }
                if useNext {
                    try KeyStore.write(key, to: "current")
                    try KeyStore.removePending()
                    rotating = false
                }
                UserDefaults.standard.set(try JSONEncoder().encode(config), forKey: "destination")
                if !automatic { draft = config }
                saved = config
                reconnect = true
                retryCount = 0
                session?.close()
                session = web
                incoming = nil
                message = ready ? "已连接" : "WebUI 已连接，等待 Codex"
                didConnect?(web)
            } catch {
                guard generation == id else { return }
                message = session == nil ? "未连接" : "仍在使用原连接"
                if case TunnelError.verify(let pin) = error {
                    verifiedDraft = config
                    verifyPin = pin
                    showSettings?()
                    return
                }
                if case TunnelError.changed = error { pinChanged = true }
                if incoming != nil { issue = TunnelError.unavailable.localizedDescription }
                else if let failure = error as? TunnelError { issue = failure.localizedDescription }
                else { issue = "无法建立 SSH 连接，请检查地址、端口和网络。\n\(error.localizedDescription)" }
                if automatic {
                    session?.close()
                    session = nil
                    disconnected?(issue ?? "连接失败")
                    if case TunnelError.changed = error { reconnect = false; showSettings?(); return }
                    if case TunnelError.rejected = error { reconnect = false; showSettings?(); return }
                    reconnect = true
                    if retryCount < 3 {
                        retryCount += 1
                        let delay = 1 << retryCount
                        Task {
                            try? await Task.sleep(for: .seconds(delay))
                            if generation == id { resume() }
                        }
                    }
                }
            }
        }
    }

    func recheckFingerprint() {
        var config = draft
        config.fingerprint = nil
        pinChanged = false
        start(config, automatic: false)
    }
}
