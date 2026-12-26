import Network
import UserNotifications
import SwiftUI
import WebUITunnel

extension UIColor {
    static let codexBlue = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0.36, green: 0.69, blue: 1, alpha: 1)
            : UIColor(red: 0.03, green: 0.35, blue: 0.87, alpha: 1)
    }
}

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = Push.shared
        let open = UNNotificationAction(identifier: PushDestination.action, title: "打开对话", options: [.foreground])
        center.setNotificationCategories([UNNotificationCategory(identifier: PushDestination.category,
            actions: [open], intentIdentifiers: [], options: [])])
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken data: Data) {
        Push.shared.didRegister(data)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Push.shared.registrationFailed()
    }

    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

@MainActor
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let connection = Connection()
    private let monitor = NWPathMonitor()
    private var tabs: UITabBarController?
    private let codex = UINavigationController()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        self.window = window
        Push.shared.scene = self
        if let response = options.notificationResponse {
            Push.shared.receive(response)
        }
        window.tintColor = .codexBlue
        connection.showSettings = { [weak self] in self?.tabs?.selectedIndex = 1 }
        connection.disconnected = { [weak self] reason in self?.showOffline(reason) }
        connection.didConnect = { [weak self] web in
            guard let self else { return }
            Push.shared.connect(web)
            let initial = tabs == nil
            if initial { showTabs() }
            let root = Browser(session: web, url: web.origin, isHome: true)
            root.onReady = { [weak self] in self?.routeNotification() }
            root.reconnect = { [weak self] in self?.connection.resume() }
            codex.setViewControllers([root], animated: false)
            tabs?.selectedIndex = 0
        }
        if connection.configured {
            showTabs()
            showOffline("正在连接…")
        } else {
            window.rootViewController = UIHostingController(rootView: NavigationStack {
                Settings(connection: connection, onboarding: true)
            })
        }
        window.makeKeyAndVisible()
        monitor.pathUpdateHandler = { [weak self] path in
            Task { @MainActor in self?.connection.network(available: path.status == .satisfied) }
        }
        monitor.start(queue: .main)
        connection.launch()
    }

    private func showTabs() {
        let tabController = UITabBarController()
        let settings = UIHostingController(rootView: NavigationStack {
            Settings(connection: connection, onboarding: false).navigationTitle("配置")
        })
        settings.tabBarItem = UITabBarItem(title: "配置", image: UIImage(systemName: "gearshape"), tag: 1)
        codex.tabBarItem = UITabBarItem(title: "Codex", image: UIImage(systemName: "terminal"), tag: 0)
        // Keep native tabs. On Duo, UIKit moves their symbols to the system
        // edge in vertical-bar poses. The WebUI owns the conversation sidebar.
        if #available(iOS 18.0, *) {
            tabController.mode = .tabBar
        }
        tabController.setViewControllers([codex, settings], animated: false)
        tabs = tabController
        window?.rootViewController = tabController
    }

    private func showOffline(_ reason: String) {
        let page = UIViewController()
        page.view.backgroundColor = .systemBackground
        let error = FailureView()
        page.view.fill(with: error)
        error.show(reason, title: reason == "正在连接…" ? "Codex" : "连接不可用", button: "前往配置") { [weak self] in
            self?.tabs?.selectedIndex = 1
        }
        codex.setViewControllers([page], animated: false)
    }

    var visibleThread: String? {
        guard tabs?.presentedViewController == nil, tabs?.selectedIndex == 0, let root = codex.viewControllers.first as? Browser,
              codex.visibleViewController === root, root.ready else { return nil }
        return root.activeThread
    }

    func routeNotification() {
        guard window?.windowScene?.activationState == .foregroundActive,
              let target = Push.shared.destination else { return }
        tabs?.dismiss(animated: false)
        tabs?.selectedIndex = 0
        codex.popToRootViewController(animated: false)
        (codex.viewControllers.first as? Browser)?.open(target)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        UIApplication.shared.isIdleTimerDisabled = true
        connection.resume()
        routeNotification()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        // The idle timer is shared by every window, including on a second display.
        UIApplication.shared.isIdleTimerDisabled = UIApplication.shared.connectedScenes.contains {
            $0 !== scene && $0.activationState == .foregroundActive
        }
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        monitor.cancel()
        (codex.viewControllers.first as? Browser)?.stopVoice()
        connection.disconnect()
    }
}
