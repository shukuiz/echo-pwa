import notify
import Darwin
import UIKit
import UserNotifications

@MainActor
final class CowatchNotificationsDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    private var collecting = false
    private var wakeToken: Int32 = 0

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let reply = UNTextInputNotificationAction(identifier: CowatchNotifications.reply, title: "回复",
            options: [], textInputButtonTitle: "发送", textInputPlaceholder: "跟 echo 说…")
        center.setNotificationCategories([UNNotificationCategory(identifier: CowatchNotifications.category,
            actions: [reply], intentIdentifiers: [], options: [])])
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }

        notify_register_dispatch(CowatchNotifications.wakeName, &wakeToken, .main) { [weak self] _ in
            Task { @MainActor in await self?.collectIfNeeded() }
        }
        return true
    }

    func collectIfNeeded() async {
        let defaults = CowatchConfig.groupDefaults ?? .standard
        let config = CowatchConfig.load(from: defaults)
        let notifications = CowatchNotifications(config: config, defaults: defaults)
        guard notifications.needsHost, !collecting else { return }
        collecting = true
        defer { collecting = false }
        do {
            let (data, response) = try await CowatchHTTP.session.data(for: config.inbox(after: notifications.lastID))
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return }
            let messages = try JSONDecoder().decode([CowatchMessage].self, from: data)
            let before = notifications.lastID
            await notifications.deliver(messages, fromExtension: false)
            if notifications.lastID > before {
                _ = try await CowatchHTTP.session.data(for: config.inbox(after: notifications.lastID))
            }
        } catch { /* 游标会随下次心跳或主 App 恢复时再次同步。 */ }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        guard response.actionIdentifier == CowatchNotifications.reply,
              let input = response as? UNTextInputNotificationResponse else { completionHandler(); return }
        let defaults = CowatchConfig.groupDefaults ?? .standard
        let config = CowatchConfig.load(from: defaults)
        let text = input.userText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { completionHandler(); return }
        let app = UIApplication.shared
        var token: UIBackgroundTaskIdentifier = .invalid
        var request: URLSessionDataTask?
        var finished = false
        func finish(_ success: Bool) {
            guard !finished else { return }
            finished = true
            if !success {
                let content = UNMutableNotificationContent()
                content.title = "echo"
                content.body = "后台回复发送失败，点开共看可以重新发送。"
                defaults.set(text, forKey: "CowatchUnsentReply")
                center.add(UNNotificationRequest(identifier: "cowatch-unsent", content: content, trigger: nil),
                           withCompletionHandler: nil)
            }
            if token != .invalid { app.endBackgroundTask(token) }
            completionHandler()
        }
        token = app.beginBackgroundTask(withName: "共看回复") {
            request?.cancel()
            finish(false)
        }
        do {
            request = CowatchHTTP.session.dataTask(with: try config.say(text)) { _, response, error in
                let accepted = error == nil && (response as? HTTPURLResponse)?.statusCode == 202
                DispatchQueue.main.async { finish(accepted) }
            }
            request?.resume()
        } catch { finish(false) }
    }
}
