import ReplayKit
import SwiftUI
import UIKit

@main
struct CowatchApp: App {
    var body: some Scene {
        WindowGroup { CowatchView() }
    }
}

private struct CowatchView: View {
    private let groupDefaults: UserDefaults?
    @State private var config: CowatchConfig
    @State private var result = ""
    @State private var testing = false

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
                        BroadcastPicker()
                            .frame(width: 72, height: 64)
                            .background(Color.accentColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 16))
                        Text("开始共看")
                            .font(.headline)
                            .accessibilityHidden(true)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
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
                        result = groupDefaults == nil ? "已保存到本机，录屏插件会使用打包时的配置" : "已保存"
                    }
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
            .navigationTitle("echo 共看")
        }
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
            appGroupOK: groupDefaults != nil, event: nil, frame: nil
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
    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 72, height: 64))
        if let bundleID = Bundle.main.bundleIdentifier {
            picker.preferredExtension = bundleID + ".broadcast"
        }
        picker.showsMicrophoneButton = false
        picker.accessibilityLabel = "开始共看"
        picker.subviews.compactMap { $0 as? UIButton }.first?.accessibilityLabel = "开始共看"
        return picker
    }

    func updateUIView(_ picker: RPSystemBroadcastPickerView, context: Context) {}
}
