import SwiftUI
import WebUITunnel

struct Settings: View {
    @ObservedObject var connection: Connection
    let onboarding: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var narrow = false
    private var stacked: Bool { narrow || typeSize >= .xxLarge }
    @AppStorage("visibleCompletionSound") private var visibleCompletionSound = true
    @State private var copied = false
    @ObservedObject private var push = Push.shared
    @State private var confirmRotation = false
    @FocusState private var field: Field?
    private enum Field { case host, username, ssh, web }

    private static let versionLabel: String = {
        let bundle = Bundle.main
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "—"
        let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "—"
        return "Codex Mobile \(version)（构建号 \(build)）"
    }()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if onboarding {
                    HStack(spacing: 13) {
                        Image(systemName: "terminal.fill").font(.title)
                            .foregroundStyle(.white).frame(width: 52, height: 52)
                            .background(LinearGradient(colors: [Color(red: 0.11, green: 0.53, blue: 1), Color(red: 0.08, green: 0.22, blue: 0.76)], startPoint: .topLeading, endPoint: .bottomTrailing), in: .rect(cornerRadius: 15))
                        VStack(alignment: .leading, spacing: 4) {
                            Text("连接 Codex").font(.title.bold())
                            Text("通过 SSH 访问电脑上的 WebUI").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }.padding(.top, 18)
                } else {
                    Label(connection.message.isEmpty ? "未连接" : connection.message,
                          systemImage: connection.session == nil ? "circle.dotted" : "checkmark.circle.fill")
                        .foregroundStyle(connection.session == nil ? Color.secondary : Color(uiColor: .codexBlue))
                }

                block("服务器", icon: "server.rack") {
                    row("主机", "域名或 IP 地址", $connection.draft.host, .host, .URL)
                    Divider()
                    row("用户名", "SSH 账号", $connection.draft.username, .username, .asciiCapable)
                    Divider()
                    row("SSH 端口", "22", $connection.draft.port, .ssh, .numberPad)
                    Divider()
                    row("WebUI 端口", "8899", $connection.draft.webPort, .web, .numberPad)
                }

                block(connection.rotating ? "待授权的新公钥" : "本机公钥", icon: "key.horizontal") {
                    Text(connection.publicKey.isEmpty ? "无法获取设备密钥" : connection.publicKey)
                        .font(.system(.footnote, design: .monospaced))
                        .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        .padding(.vertical, 14)
                    Divider()
                    HStack {
                        Button {
                            UIPasteboard.general.string = connection.publicKey
                            copied = true
                            Task { try? await Task.sleep(for: .seconds(2)); copied = false }
                        } label: {
                            Label(copied ? "已复制" : "复制公钥", systemImage: copied ? "checkmark" : "doc.on.doc")
                        }.disabled(connection.publicKey.isEmpty)
                        Spacer()
                        Button(connection.rotating ? "撤销更换" : "重新生成") {
                            if connection.rotating { connection.rotate() } else { confirmRotation = true }
                        }.foregroundStyle(.secondary)
                    }.font(.subheadline.weight(.medium)).frame(minHeight: 50)
                }

                Text("将公钥添加到目标账号的 ~/.ssh/authorized_keys 后再连接。私钥仅保存在这台手机上。")
                    .font(.footnote).foregroundStyle(.secondary).padding(.top, -12)
                if !onboarding {
                    Toggle("接收任务通知", isOn: Binding(get: { push.enabled }, set: { push.setEnabled($0) }))
                    Text(push.message.isEmpty ? "接收所有会话的任务状态、提问和审批提醒。" : push.message)
                        .font(.footnote).foregroundStyle(.secondary).padding(.top, -12)
                    if push.enabled {
                        NavigationLink {
                            Form {
                                Section("通知类型") {
                                    Toggle("等待回答", isOn: $push.preferences.question)
                                    Toggle("等待审批", isOn: $push.preferences.approval)
                                    Toggle("任务完成", isOn: $push.preferences.completed)
                                    Toggle("任务失败", isOn: $push.preferences.failed)
                                    Toggle("任务中断", isOn: $push.preferences.interrupted)
                                }
                                Section {
                                    Toggle("显示会话标题", isOn: $push.preferences.showTitle)
                                    Toggle("显示内容摘要", isOn: $push.preferences.showContent)
                                } header: {
                                    Text("通知预览")
                                } footer: {
                                    Text("启用后，所选信息会通过 Apple 推送，可能显示在锁屏上。私密问题始终隐藏。")
                                }
                                Section {
                                    Toggle("隐藏当前会话通知", isOn: $push.preferences.silenceActive)
                                    if push.preferences.silenceActive && push.preferences.completed {
                                        Toggle("保留任务完成提示音", isOn: $visibleCompletionSound)
                                    }
                                } footer: {
                                    Text(push.message)
                                }
                                Section("最近一次通知点击") {
                                    Text(push.lastResponse ?? "尚未收到点击")
                                }
                            }.navigationTitle("通知设置").navigationBarTitleDisplayMode(.inline)
                        } label: {
                            HStack {
                                Label("通知设置", systemImage: "bell.badge")
                                Spacer()
                                Image(systemName: "chevron.right").foregroundStyle(.secondary)
                            }.frame(minHeight: 44)
                        }
                    }
                }
                if let pin = connection.savedFingerprint {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("已保存的主机指纹").font(.footnote.bold())
                        Text(pin).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                    }.foregroundStyle(.secondary)
                }
                if let issue = connection.issue {
                    Text(issue).foregroundStyle(.red).font(.subheadline)
                    if connection.pinChanged {
                        Button("重新获取指纹并核对") { connection.recheckFingerprint() }
                    }
                }
                Button {
                    field = nil
                    if connection.publicKey.isEmpty { connection.loadIdentity() }
                    else { connection.connect() }
                } label: {
                    HStack {
                        if connection.busy { ProgressView().tint(.white) }
                        Text(connection.busy ? connection.message : (onboarding ? "测试连接并进入" : "保存并连接"))
                            .font(.headline)
                    }.frame(maxWidth: .infinity, minHeight: 38)
                }
                .buttonStyle(.borderedProminent).controlSize(.large)
                .tint(Color(red: 0.03, green: 0.35, blue: 0.87))
                .foregroundStyle(.white)
                if !onboarding && connection.session != nil {
                    Button("断开连接", role: .destructive) { connection.disconnect() }
                        .frame(maxWidth: .infinity)
                }
                Text(verbatim: Self.versionLabel)
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .textSelection(.enabled)
            }
            .disabled(connection.busy)
            .frame(maxWidth: 620, alignment: .leading)
            .padding(.horizontal, 20).padding(.vertical, 16)
            .onGeometryChange(for: Bool.self) { $0.size.width < 360 } action: { narrow = $0 }
            .frame(maxWidth: .infinity)
        }
        .background(Color(uiColor: .systemGroupedBackground))
        .tint(Color(uiColor: .codexBlue))
        .scrollDismissesKeyboard(.interactively)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("完成") { field = nil }
            }
        }
        .alert("确认 SSH 主机指纹", isPresented: Binding(
            get: { connection.verifyPin != nil },
            set: { if !$0 { connection.verifyPin = nil } }
        ), presenting: connection.verifyPin) { pin in
            Button("取消", role: .cancel) {}
            Button("已核对，继续连接") { connection.approve(pin) }
        } message: { pin in
            Text("\(connection.draft.host)\n\(pin)\n请通过可信渠道与服务器的主机指纹核对。")
        }
        .confirmationDialog("需要在服务器上授权新公钥。新密钥连接成功前保留旧密钥，成功后请从服务器移除旧公钥。",
                            isPresented: $confirmRotation, titleVisibility: .visible) {
            Button("生成新密钥") { connection.rotate() }
        }
    }

    private func block<Content: View>(_ heading: String, icon: String,
                                      @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Label(heading, systemImage: icon).font(.subheadline.weight(.semibold))
            VStack(alignment: .leading, spacing: 0, content: content)
                .padding(.horizontal, 16).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(uiColor: .secondarySystemGroupedBackground), in: .rect(cornerRadius: 16))
        }
    }

    private func row(_ title: String, _ hint: String, _ value: Binding<String>,
                     _ id: Field, _ keyboard: UIKeyboardType) -> some View {
        let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        return layout {
            Text(title).font(.subheadline).layoutPriority(1)
            TextField(hint, text: value).multilineTextAlignment(stacked ? .leading : .trailing)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .keyboardType(keyboard).focused($field, equals: id).accessibilityLabel(title)
        }.padding(.vertical, stacked ? 10 : 0).frame(minHeight: 50)
    }
}
