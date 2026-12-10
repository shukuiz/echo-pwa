import notify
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
            options: [], textInputButtonTitle: "发送", textInputPlaceholder: "跟祂说…")
        let quiet = UNNotificationAction(identifier: CowatchNotifications.quiet, title: "安静 10 分钟", options: [])
        center.setNotificationCategories([UNNotificationCategory(identifier: CowatchNotifications.category,
            actions: [reply, quiet], intentIdentifiers: [], options: [])])
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        notify_register_dispatch(CowatchNotifications.wakeName, &wakeToken, .main) { [weak self] _ in
            Task { @MainActor in await self?.collectIfNeeded() }
        }
        return true
    }

    func collectIfNeeded() async {
        guard !collecting else { return }
        let defaults = CowatchConfig.groupDefaults ?? .standard
        let config = CowatchConfig.load(from: defaults)
        collecting = true
        defer { collecting = false }
        do {
            let (data, response) = try await CowatchHTTP.session.data(for: config.inbox())
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return }
            let messages = try JSONDecoder().decode([CowatchMessage].self, from: data)
            await CowatchNotifications(config: config).deliver(messages, fromExtension: false)
        } catch { /* 服务器仍会按每条通知的确认期限处理。 */ }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let defaults = CowatchConfig.groupDefaults ?? .standard
        let config = CowatchConfig.load(from: defaults)
        let info = response.notification.request.content.userInfo
        let draft: CowatchReply?
        let action: URLRequest?
        if response.actionIdentifier == CowatchNotifications.reply,
           let input = response as? UNTextInputNotificationResponse {
            let text = input.userText.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { completionHandler(); return }
            let message = CowatchReply(text: text, sessionId: info["sessionId"] as? String, videoId: info["videoId"] as? String)
            draft = message
            action = try? config.say(message)
        } else if response.actionIdentifier == CowatchNotifications.quiet {
            draft = nil
            action = try? config.quiet()
        } else {
            completionHandler()
            return
        }

        let app = UIApplication.shared
        var taskID: UIBackgroundTaskIdentifier = .invalid
        var request: URLSessionDataTask?
        var finished = false
        func complete() {
            if taskID != .invalid {
                let id = taskID
                taskID = .invalid
                app.endBackgroundTask(id)
            }
            completionHandler()
        }
        func finish(_ success: Bool) {
            guard !finished else { return }
            finished = true
            if !success {
                let content = UNMutableNotificationContent()
                content.title = info["roleName"] as? String ?? "祂"
                if let draft {
                    draft.saveDraft(defaults)
                    content.body = "回复还没发出，打开共看可以重发。"
                } else {
                    content.body = "暂时没能暂停发言。"
                }
                center.add(UNNotificationRequest(identifier: "cowatch-action-error", content: content, trigger: nil)) { _ in
                    DispatchQueue.main.async { complete() }
                }
                return
            }
            complete()
        }
        guard let action else { finish(false); return }
        taskID = app.beginBackgroundTask(withName: "共看通知操作") {
            request?.cancel()
            finish(false)
        }
        request = CowatchHTTP.session.dataTask(with: action) { _, response, error in
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            let accepted = error == nil && (200..<300).contains(code)
            DispatchQueue.main.async { finish(accepted) }
        }
        request?.resume()
    }
}
