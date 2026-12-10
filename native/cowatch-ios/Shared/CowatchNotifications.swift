import AVFoundation
import Foundation
import notify
import OSLog
import UserNotifications

struct CowatchMessage: Decodable {
    let id: Int64
    let text: String
    let title: String?
    let ja: String?
    let zh: String?
    let sessionId: String?
    let videoId: String?
    let voice: String?
}

struct HeartbeatReply: Decodable {
    let settings: CowatchSettings?
    let messages: [CowatchMessage]
}

actor CowatchNotifications {
    static let category = "ECHO_COWATCH"
    static let reply = "ECHO_COWATCH_REPLY"
    static let quiet = "ECHO_COWATCH_QUIET"
    static let wakeName = "com.shukuiz.echo.cowatch.notifications"
    private static let logger = Logger(subsystem: "com.shukuiz.echo.cowatch", category: "Notifications")

    private let config: CowatchConfig
    private let defaults: UserDefaults
    private let key: String
    private var delivering = false

    init(config: CowatchConfig) {
        self.config = config
        defaults = CowatchConfig.groupDefaults ?? .standard
        key = "CowatchInbox." + config.server
    }

    private var deliveredIDs: [Int64] {
        (defaults.array(forKey: key + ".delivered") ?? []).compactMap { ($0 as? NSNumber)?.int64Value }
    }

    func deliver(_ messages: [CowatchMessage], fromExtension: Bool) async {
        guard !delivering, !messages.isEmpty else { return }
        delivering = true
        defer { delivering = false }

        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        guard [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus) else {
            if fromExtension { notify_post(Self.wakeName) }
            return
        }
        if settings.soundSetting != .enabled {
            Self.logger.notice("通知声音未启用，soundSetting=\(settings.soundSetting.rawValue)")
        }

        var failed = false
        for message in messages {
            if deliveredIDs.contains(message.id) {
                acknowledge(message.id)
                continue
            }
            let content = UNMutableNotificationContent()
            content.title = message.title ?? "祂"
            let lines = [message.ja, message.zh].compactMap { $0 }.filter { !$0.isEmpty }
            content.body = lines.isEmpty ? message.text : lines.joined(separator: "\n")
            content.sound = await sound(for: message)
            content.categoryIdentifier = Self.category
            content.threadIdentifier = Self.category
            if let session = message.sessionId { content.userInfo["sessionId"] = session }
            if let video = message.videoId { content.userInfo["videoId"] = video }
            content.userInfo["roleName"] = content.title
            let request = UNNotificationRequest(identifier: "cowatch-\(message.id)", content: content, trigger: nil)
            do {
                try await center.add(request)
                var delivered = deliveredIDs
                delivered.append(message.id)
                defaults.set(Array(delivered.suffix(40)), forKey: key + ".delivered")
                defaults.set(defaults.integer(forKey: key + ".count") + 1, forKey: key + ".count")
                acknowledge(message.id)
            } catch {
                // 每条都独立尝试。主 App 若正好能运行，也可以代投失败的通知。
                let failure = error as NSError
                Self.logger.error("通知提交失败 id=\(message.id) \(failure.domain, privacy: .public) \(failure.code)")
                failed = true
            }
        }
        if fromExtension && failed { notify_post(Self.wakeName) }
    }

    private func acknowledge(_ id: Int64) {
        guard let request = try? config.acknowledge(id) else { return }
        CowatchHTTP.session.dataTask(with: request).resume()
    }

    private func sound(for message: CowatchMessage) async -> UNNotificationSound {
        guard defaults.object(forKey: "CowatchReadJapanese") as? Bool != false,
              let voice = message.voice else { return .default }
        guard let id = message.sessionId, UUID(uuidString: id) != nil,
              voice == "cowatch-\(message.id).wav" else {
            Self.logger.error("朗读编号无效 id=\(message.id)")
            return .default
        }
        guard let group = CowatchConfig.groupID,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
            Self.logger.error("App Group 不可用，无法保存通知朗读 id=\(message.id)")
            return .default
        }
        let files = FileManager.default
        let folder = container.appendingPathComponent("Library/Sounds", isDirectory: true)
        let name = "cowatch-\(id)-\(message.id).wav"
        let destination = folder.appendingPathComponent(name)
        var stage = "创建下载请求"
        do {
            if !files.fileExists(atPath: destination.path) {
                let request = try config.voice(session: id, name: voice)
                // download 把响应流直接写进临时文件，避免在插件里累积整段音频。
                stage = "下载"
                let (temporary, response) = try await CowatchHTTP.soundSession.download(for: request)
                defer { try? files.removeItem(at: temporary) }
                let http = response as? HTTPURLResponse
                guard http?.statusCode == 200, http?.mimeType == "audio/wav" else {
                    Self.logger.error("朗读下载响应无效 id=\(message.id) HTTP=\(http?.statusCode ?? 0) MIME=\(http?.mimeType ?? "无", privacy: .public)")
                    return .default
                }
                stage = "校验 WAV"
                let size = try temporary.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                // 已排队的旧版朗读仍可能是 16 kHz WAV。
                guard size > 44, size <= 960_044 else {
                    Self.logger.error("朗读 WAV 大小无效 id=\(message.id) bytes=\(size)")
                    return .default
                }
                let wave = temporary.appendingPathExtension("wav")
                defer { try? files.removeItem(at: wave) }
                try files.moveItem(at: temporary, to: wave)
                let duration = try wavDuration(at: wave)
                guard duration > 0, duration < 30 else {
                    Self.logger.error("朗读 WAV 时长无效 id=\(message.id) seconds=\(duration)")
                    return .default
                }
                stage = "写入 Library/Sounds"
                try files.createDirectory(at: folder, withIntermediateDirectories: true)
                do { try files.moveItem(at: wave, to: destination) }
                catch {
                    guard files.fileExists(atPath: destination.path) else { throw error }
                }
            }
            cleanSounds(in: folder, keeping: destination)
            return UNNotificationSound(named: UNNotificationSoundName(rawValue: name))
        } catch {
            let failure = error as NSError
            Self.logger.error("通知朗读\(stage, privacy: .public)失败 id=\(message.id) \(failure.domain, privacy: .public) \(failure.code)")
            return .default
        }
    }

    private func wavDuration(at url: URL) throws -> Double {
        let audio = try AVAudioFile(forReading: url)
        let sampleRate = audio.fileFormat.sampleRate
        guard sampleRate > 0 else { return 0 }
        return Double(audio.length) / sampleRate
    }

    private func cleanSounds(in folder: URL, keeping current: URL) {
        let key = URLResourceKey.contentModificationDateKey
        guard let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [key]) else { return }
        let currentName = current.lastPathComponent
        let older = files.filter {
            $0.lastPathComponent != currentName && $0.lastPathComponent.hasPrefix("cowatch-") && $0.pathExtension == "wav"
        }.map { file in
            (file, (try? file.resourceValues(forKeys: [key]).contentModificationDate) ?? .distantPast)
        }.sorted { $0.1 > $1.1 }
        for (file, _) in older.dropFirst(19) { try? FileManager.default.removeItem(at: file) }
    }
}
