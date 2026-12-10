import Darwin
import notify
import Foundation
import UserNotifications

struct CowatchMessage: Decodable {
    let id: Int64
    let text: String
}

struct HeartbeatReply: Decodable {
    let messages: [CowatchMessage]
}

final class CowatchNotifications {
    static let category = "ECHO_COWATCH"
    static let reply = "ECHO_COWATCH_REPLY"
    static let wakeName = "com.shukuiz.echo.cowatch.notifications"
    private let defaults: UserDefaults
    private let key: String

    init(config: CowatchConfig, defaults: UserDefaults) {
        self.defaults = defaults
        key = "CowatchInbox." + config.server
    }

    var lastID: Int64 { (defaults.object(forKey: key) as? NSNumber)?.int64Value ?? 0 }
    var needsHost: Bool { defaults.bool(forKey: key + ".host") }
    var count: Int { defaults.integer(forKey: key + ".count") }

    func startBroadcast() {
        defaults.removeObject(forKey: key + ".host")
        defaults.set(0, forKey: key + ".count")
    }

    private func didSchedule(_ id: Int64) {
        defaults.set(NSNumber(value: id), forKey: key)
        defaults.set(count + 1, forKey: key + ".count")
    }

    func deliver(_ messages: [CowatchMessage], fromExtension: Bool) async {
        if fromExtension && needsHost {
            wakeHost()
            return
        }
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        for message in messages where message.id > lastID {
            let content = UNMutableNotificationContent()
            content.title = "echo"
            content.body = message.text
            content.sound = .default
            content.categoryIdentifier = Self.category
            content.threadIdentifier = Self.category
            let request = UNNotificationRequest(identifier: "cowatch-\(message.id)", content: content, trigger: nil)
            do {
                guard [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus) else {
                    throw CocoaError(.userCancelled)
                }
                try await center.add(request)
                didSchedule(message.id)
            } catch {
                // 插件无权调度时交给可运行的主 App。保留游标，断线后服务器仍能补推。
                if fromExtension {
                    defaults.set(true, forKey: key + ".host")
                    wakeHost()
                }
                break
            }
        }
    }

    private func wakeHost() {
        notify_post(Self.wakeName)
    }
}
