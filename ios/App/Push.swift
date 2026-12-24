import UIKit
import UserNotifications
import WebUITunnel

struct PushPreferences: Codable {
    var completed = true
    var failed = true
    var interrupted = true
    var question = true
    var approval = true
    var showTitle = true
    var showContent = false
    var silenceActive = true
}

struct PushDestination: Sendable {
    static let category = "CODEX_THREAD"
    static let action = "OPEN_THREAD"
    let id: String
    let fields: [String: String]

    init?(_ response: UNNotificationResponse) {
        let request = response.notification.request
        let info = request.content.userInfo
        guard [UNNotificationDefaultActionIdentifier, Self.action].contains(response.actionIdentifier),
              let thread = info["threadId"] as? String, !thread.isEmpty else { return nil }
        id = request.identifier + "-" + String(response.notification.date.timeIntervalSince1970)
        var values = ["threadId": thread]
        for key in ["turnId", "requestKey"] { values[key] = info[key] as? String }
        fields = values
    }
}

@MainActor
final class Push: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = Push()
    @Published private(set) var enabled = UserDefaults.standard.bool(forKey: "completionAlerts")
    @Published private(set) var registered = false
    @Published private(set) var message = ""
    @Published var preferences = (try? JSONDecoder().decode(PushPreferences.self,
        from: UserDefaults.standard.data(forKey: "pushPreferences") ?? Data())) ?? PushPreferences() {
        didSet {
            UserDefaults.standard.set(try? JSONEncoder().encode(preferences), forKey: "pushPreferences")
            if enabled { synchronize() }
        }
    }
    weak var scene: SceneDelegate?
    @Published private(set) var lastResponse = UserDefaults.standard.string(forKey: "lastNotificationResponse")
    private var lastTap: String?
    private var tapDate = Date()

    private func record(_ state: String) {
        let time = tapDate.formatted(date: .abbreviated, time: .standard)
        lastResponse = "\(time) · \(state)"
        UserDefaults.standard.set(lastResponse, forKey: "lastNotificationResponse")
    }

    func receive(_ response: UNNotificationResponse) {
        guard let target = PushDestination(response) else {
            tapDate = Date()
            record("通知缺少对话信息")
            return
        }
        open(target)
    }

    private(set) var destination: PushDestination?

    func open(_ target: PushDestination) {
        guard target.id != lastTap else { return }
        lastTap = target.id
        tapDate = Date()
        record("已收到点击，等待打开对话")
        destination = target
        scene?.routeNotification()
    }

    func handled(_ id: String) {
        guard destination?.id == id else { return }
        destination = nil
        record("已打开对话")
    }

    private weak var session: WebSession?
    private var token: String?
    private var operation: Task<Void, Never>?
    private var revision = UUID()

    func connect(_ next: WebSession) {
        session = next
        registered = false
        synchronize()
    }

    func setEnabled(_ value: Bool) {
        enabled = value
        UserDefaults.standard.set(value, forKey: "completionAlerts")
        if !value {
            token = nil
            UIApplication.shared.unregisterForRemoteNotifications()
        }
        synchronize()
    }

    func didRegister(_ bytes: Data) {
        guard enabled else { return }
        token = bytes.map { String(format: "%02x", $0) }.joined()
        synchronize()
    }

    func registrationFailed() {
        registered = false
        message = "未取得 Apple 设备令牌。请检查网络和签名，再尝试重新开启。"
    }

    func synchronize() {
        guard let web = session else { return }
        let id = UUID()
        revision = id
        let previous = operation
        operation = Task {
            await previous?.value
            guard id == revision else { return }
            if enabled {
                message = "正在同步通知设置…"
                let center = UNUserNotificationCenter.current()
                let allowed = try? await center.requestAuthorization(options: [.alert, .sound])
                guard id == revision else { return }
                if allowed != true {
                    setEnabled(false)
                    message = "请在系统设置中允许通知。"
                    return
                }
                if !web.apns {
                    message = "服务器未启用 APNs。应用被挂起后无法提醒。"
                    return
                }
                if token == nil {
                    message = "正在申请 Apple 推送令牌…"
                    UIApplication.shared.registerForRemoteNotifications()
                    return
                }
            } else {
                registered = false
                if !message.hasPrefix("请在系统设置") { message = "" }
                guard web.apns, UserDefaults.standard.bool(forKey: "pushWasRegistered") else { return }
            }
            do {
                let installation: Data
                if let saved = try KeyStore.read("push-installation") { installation = saved }
                else {
                    installation = DeviceKey.generate()
                    try KeyStore.write(installation, to: "push-installation")
                }
                var fields: [String: Any] = ["installation": installation.map { String(format: "%02x", $0) }.joined()]
                var request = try web.request(web.origin.appendingPathComponent("api/mobile/push"))
                request.httpMethod = enabled ? "PUT" : "DELETE"
                if enabled {
                    fields["preferences"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(preferences))
                    fields["token"] = token
                    fields["topic"] = Bundle.main.bundleIdentifier
                    #if DEBUG
                    fields["environment"] = "sandbox"
                    #else
                    fields["environment"] = "production"
                    #endif
                    UserDefaults.standard.set(true, forKey: "pushWasRegistered")
                }
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = try JSONSerialization.data(withJSONObject: fields)
                let (_, response) = try await web.http.data(for: request)
                guard id == revision else { return }
                if (response as? HTTPURLResponse)?.statusCode == 409 {
                    message = "服务器推送环境与 App 签名不匹配。"
                    return
                }
                guard (response as? HTTPURLResponse)?.statusCode == 204 else { throw URLError(.badServerResponse) }
                registered = enabled
                UserDefaults.standard.set(enabled, forKey: "pushWasRegistered")
                if enabled { message = "已同步通知设置，适用于此服务器的所有会话。" }
            } catch {
                if id == revision {
                    registered = false
                    message = enabled ? "远程推送注册失败，重连后会重试。" : "服务器暂时无法注销，重连后会重试。"
                }
            }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        let thread = notification.request.content.userInfo["threadId"] as? String
        let completed = notification.request.content.userInfo["event"] as? String == "completed"
        return await MainActor.run {
            guard enabled else { return [] }
            if preferences.silenceActive && thread != nil && scene?.visibleThread == thread {
                let chime = UserDefaults.standard.object(forKey: "visibleCompletionSound") as? Bool ?? true
                return completed && preferences.completed && chime ? [.sound] : []
            }
            return [.banner, .sound]
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse) async {
        await receive(response)
    }
}
