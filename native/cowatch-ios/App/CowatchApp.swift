import ReplayKit
import SwiftUI
import UIKit

@main
struct CowatchApp: App {
    @UIApplicationDelegateAdaptor(CowatchNotificationsDelegate.self) private var notifications
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            CowatchView()
                .onChange(of: phase) { value in
                    if value == .active { Task { await notifications.collectIfNeeded() } }
                }
        }
    }
}

private struct CowatchView: View {
    private let groupDefaults: UserDefaults?
    @State private var config: CowatchConfig
    @State private var result = ""
    @State private var testing = false
    @State private var settings: CowatchSettings?
    @State private var syncing = false
    @State private var draft = ""
    @State private var restoredReply: CowatchReply?
    @State private var sending = false
    @Environment(\.scenePhase) private var phase

    init() {
        let defaults = CowatchConfig.groupDefaults
        groupDefaults = defaults
        _config = State(initialValue: CowatchConfig.load(from: defaults ?? .standard))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(spacing: 3) {
                        BroadcastPicker(microphone: settings?.microphone ?? false)
                            .frame(width: 72, height: 64)
                            .background(Color.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 16))
                        Text("开始共看")
                            .font(.headline)
                            .accessibilityHidden(true)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                }

                Section("共看设置") {
                    if let settings {
                        Picker("开口频率", selection: Binding(get: { settings.level }, set: { selected in
                            syncing = true
                            Task { await syncSettings(level: selected) }
                        })) {
                            ForEach(CowatchLevel.allCases, id: \.self) { Text($0.title).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        Toggle("让祂听见我说话", isOn: Binding(get: { settings.microphone }, set: { enabled in
                            syncing = true
                            Task { await syncSettings(microphone: enabled) }
                        }))
                        .tint(Color(uiColor: .systemGreen))
                        .disabled(groupDefaults == nil)
                    } else if syncing {
                        ProgressView("正在读取共看设置…")
                    } else {
                        Button("重新读取设置") {
                            syncing = true
                            Task { await syncSettings() }
                        }
                    }
                }
                .disabled(syncing)
                Section {
                    HStack {
                        TextField("跟祂说…", text: $draft)
                            .onChange(of: draft) { value in
                                if value.isEmpty { restoredReply = nil }
                            }
                        Button("发送") {
                            sending = true
                            Task { await sendDraft() }
                        }.disabled(sending || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                Section("连接设置") {
                    TextField("服务器地址", text: $config.server)
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("令牌", text: $config.token)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("保存") {
                        config = trimmedConfig
                        config.save(to: groupDefaults ?? .standard)
                        syncing = true
                        settings = nil
                        Task { await syncSettings() }
                        result = groupDefaults == nil ? "已保存到本机，录屏插件会使用打包时的配置" : "已保存"
                    }
                    .disabled(syncing)
                    Button(testing ? "测试中…" : "测试连接") {
                        let input = trimmedConfig
                        testing = true
                        Task { await testConnection(input) }
                    }
                    .disabled(testing)
                    if !result.isEmpty {
                        Text(result).font(.callout)
                    }
                }

                Text("\(groupDefaults == nil ? "App Group 不可用" : "App Group 可用（\(CowatchConfig.groupID ?? "")）") · \(CowatchConfig.bundleID)")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
            }
            .navigationTitle("共看")
            .tint(.primary)
            .task {
                restoreDraft()
                syncing = true
                await syncSettings()
            }
            .onChange(of: phase) { value in
                if value == .active {
                    restoreDraft()
                    if !syncing {
                        settings = nil
                        syncing = true
                        Task { await syncSettings() }
                    }
                }
            }
        }
    }

    private var defaults: UserDefaults { groupDefaults ?? .standard }

    private func restoreDraft() {
        guard draft.isEmpty, let saved = CowatchReply.loadDraft(defaults) else { return }
        restoredReply = saved
        draft = saved.text
    }

    @MainActor
    private func syncSettings(microphone: Bool? = nil, level: CowatchLevel? = nil) async {
        defer { syncing = false }
        do {
            let request = try CowatchConfig.load(from: defaults).settings(microphone: microphone, level: level)
            let (data, response) = try await CowatchHTTP.session.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            let saved = try JSONDecoder().decode(CowatchSettings.self, from: data)
            saved.save(to: groupDefaults)
            settings = saved
        } catch {
            result = "共看设置同步失败，请检查连接"
        }
    }

    @MainActor
    private func sendDraft() async {
        defer { sending = false }
        let input = draft
        guard input.unicodeScalars.count <= 500 else { result = "最多可以发 500 字"; return }
        do {
            let reply = CowatchReply(text: input, sessionId: restoredReply?.sessionId, videoId: restoredReply?.videoId)
            let request = try CowatchConfig.load(from: defaults).say(reply)
            let (_, response) = try await CowatchHTTP.session.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 202 else { throw URLError(.badServerResponse) }
            if input == draft { draft = "" }
            defaults.removeObject(forKey: "CowatchUnsentReply")
            restoredReply = nil
            result = "已发给祂"
        } catch { result = "发送失败，请再试一次" }
    }

    private var trimmedConfig: CowatchConfig {
        CowatchConfig(
            server: config.server.trimmingCharacters(in: .whitespacesAndNewlines),
            token: config.token.trimmingCharacters(in: .whitespacesAndNewlines)
        )
    }

    @MainActor
    private func testConnection(_ input: CowatchConfig) async {
        defer { testing = false }
        let heartbeat = Heartbeat(
            seq: 0, w: 0, h: 0, bytes: 0, changed: 0,
            appGroupOK: groupDefaults != nil, event: nil, frame: nil, connectionTest: true
        )
        do {
            let request = try input.request(for: heartbeat)
            let (data, response) = try await CowatchHTTP.session.data(for: request)
            guard let status = (response as? HTTPURLResponse)?.statusCode else {
                result = "服务器响应无效"
                return
            }
            switch status {
            case 200:
                let ack = try? JSONDecoder().decode(Acknowledgment.self, from: data)
                result = ack?.ok == true && ack?.seq == 0 ? "连接成功，后端已收到心跳" : "后端响应不是有效的心跳确认"
            case 401: result = "令牌不正确（401）"
            case 503: result = "后端暂不可用，请检查共看令牌配置（503）"
            default: result = "连接失败（HTTP \(status)）"
            }
        } catch {
            result = error.localizedDescription
        }
    }

    private struct Acknowledgment: Decodable {
        let ok: Bool
        let seq: Int
    }
}

private struct BroadcastPicker: UIViewRepresentable {
    let microphone: Bool
    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 72, height: 64))
        if let bundleID = Bundle.main.bundleIdentifier {
            picker.preferredExtension = bundleID + ".broadcast"
        }
        picker.showsMicrophoneButton = microphone
        picker.accessibilityLabel = "开始共看"
        picker.subviews.compactMap { $0 as? UIButton }.first?.accessibilityLabel = "开始共看"
        return picker
    }

    func updateUIView(_ picker: RPSystemBroadcastPickerView, context: Context) {
        picker.showsMicrophoneButton = microphone
    }
}
