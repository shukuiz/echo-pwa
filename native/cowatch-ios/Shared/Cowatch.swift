import Darwin
import Foundation

struct CowatchConfig {
    private static let defaultGroupID = "group.com.shukuiz.echo.cowatch"
    /// 重签后 App Group 的 id 会变成签名证书里的那个，所以先从描述文件里读真实的组，再退回默认值
    static let groupID: String? = {
        let candidates = provisionedGroupIDs() + [defaultGroupID]
        return candidates.first {
            FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) != nil
        }
    }()

    static func provisionedGroupIDs() -> [String] {
        let here = Bundle.main.bundleURL
        // 插件在 xxx.app/PlugIns/yyy.appex 里，也看一下主 App 的描述文件
        let urls = [
            here.appendingPathComponent("embedded.mobileprovision"),
            here.deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("embedded.mobileprovision"),
        ]
        for url in urls {
            guard let data = try? Data(contentsOf: url),
                  let start = data.range(of: Data("<?xml".utf8)),
                  let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex)
            else { continue }
            let plistData = data.subdata(in: start.lowerBound..<end.upperBound)
            guard let plist = try? PropertyListSerialization.propertyList(from: plistData, format: nil)
                    as? [String: Any],
                  let entitlements = plist["Entitlements"] as? [String: Any],
                  let groups = entitlements["com.apple.security.application-groups"] as? [String]
            else { continue }
            let usable = groups.filter { !$0.contains("*") }
            if !usable.isEmpty { return usable }
        }
        return []
    }
    private static let serverKey = "CowatchServerURL"
    private static let tokenKey = "CowatchToken"

    var server: String
    var token: String

    static var groupDefaults: UserDefaults? {
        guard let groupID else { return nil }
        return UserDefaults(suiteName: groupID)
    }

    static var bundleID: String { Bundle.main.bundleIdentifier ?? "" }

    static func load(from defaults: UserDefaults?) -> Self {
        Self(
            server: defaults?.string(forKey: serverKey)
                ?? (Bundle.main.object(forInfoDictionaryKey: serverKey) as? String) ?? "",
            token: defaults?.string(forKey: tokenKey)
                ?? (Bundle.main.object(forInfoDictionaryKey: tokenKey) as? String) ?? ""
        )
    }

    func save(to defaults: UserDefaults) {
        defaults.set(server, forKey: Self.serverKey)
        defaults.set(token, forKey: Self.tokenKey)
    }

    func request(for heartbeat: Heartbeat) throws -> URLRequest {
        try request(path: "heartbeat", contentType: "application/json", body: JSONEncoder().encode(heartbeat))
    }

    func request(forWAV wav: Data) throws -> URLRequest {
        try request(path: "audio", contentType: "audio/wav", body: wav)
    }

    private func request(path: String, contentType: String, body: Data) throws -> URLRequest {
        guard let url = URL(string: server), url.scheme?.lowercased() == "https",
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil,
              url.query == nil, url.fragment == nil, !token.isEmpty else {
            throw CowatchError.missingConfiguration
        }

        let endpoint = url.appendingPathComponent("api").appendingPathComponent("cowatch")
            .appendingPathComponent(path)
        var request = URLRequest(url: endpoint, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.setValue(token, forHTTPHeaderField: "X-Cowatch-Token")
        request.httpBody = body
        return request
    }
}

/// 不带暗号的诊断小信号：只说插件起没起来、读没读到配置，不带画面
struct CowatchProbe: Encodable {
    static let fallbackServer = "https://echo-api.heimao030.top"

    let event: String
    let bundleId: String = CowatchConfig.bundleID
    let groupID: String = CowatchConfig.groupID ?? ""
    let groups: [String] = Array(CowatchConfig.provisionedGroupIDs().prefix(8))
    let appGroupOK: Bool
    let hasServer: Bool
    let hasToken: Bool
    let memMB: Double = physicalFootprintMB()
    let note: String

    static func send(_ probe: CowatchProbe, server: String, completion: (() -> Void)? = nil) {
        let base = URL(string: server).flatMap { $0.scheme?.lowercased() == "https" ? $0 : nil }
            ?? URL(string: fallbackServer)!
        let endpoint = base.appendingPathComponent("api").appendingPathComponent("cowatch")
            .appendingPathComponent("probe")
        var request = URLRequest(url: endpoint, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(probe)
        CowatchHTTP.session.dataTask(with: request) { _, _, _ in completion?() }.resume()
    }
}

enum CowatchError: LocalizedError {
    case missingConfiguration

    var errorDescription: String? { "请填写 HTTPS 服务器地址和令牌" }
}

struct Heartbeat: Encodable {
    let seq: Int
    let ts: Int64 = Int64(Date().timeIntervalSince1970 * 1_000)
    let w: Int
    let h: Int
    let bytes: Int
    let changed: Double
    let memMB: Double = physicalFootprintMB()
    let appGroupOK: Bool
    let bundleId: String = CowatchConfig.bundleID
    let event: String?
    let frame: String?
    var audioChunks: Int? = nil
}

enum CowatchHTTP {
    static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 10
        config.urlCache = nil
        config.httpShouldSetCookies = false
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }()

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession,
            task: URLSessionTask,
            willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest,
            completionHandler: @escaping (URLRequest?) -> Void
        ) {
            completionHandler(nil)
        }
    }
}

private func physicalFootprintMB() -> Double {
    var info = task_vm_info_data_t()
    let capacity = MemoryLayout<task_vm_info_data_t>.stride / MemoryLayout<integer_t>.stride
    var count = mach_msg_type_number_t(capacity)
    let result = withUnsafeMutablePointer(to: &info) { pointer in
        pointer.withMemoryRebound(to: integer_t.self, capacity: capacity) {
            task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
        }
    }
    guard result == KERN_SUCCESS else { return -1 }
    return Double(info.phys_footprint) / (1024 * 1024)
}
