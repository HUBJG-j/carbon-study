import SwiftUI
import WebKit
import UIKit

@main
struct CarbonStudy: App {
    var body: some Scene {
        WindowGroup { StudyRoot() }
    }
}

@MainActor
struct StudyRoot: View {
    @AppStorage("CMLConfirmedOrigin") private var address = ""
    @State private var editing = false
    @State private var input = ""
    @State private var invalid = false
    private let green = Color(red: 0.15, green: 0.37, blue: 0.30)

    var body: some View {
        Group {
            if !editing, let host = PrivateHost(address) {
                PrivateStudy(host: host) {
                    input = address
                    editing = true
                }.id(host.url.absoluteString)
            } else {
                ZStack {
                    Color(red: 0.98, green: 0.98, blue: 0.96).ignoresSafeArea()
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            Label("CML  /  碳基小模型训练台", systemImage: "atom")
                                .font(.headline).foregroundStyle(green)
                            Text("连接你的训练台").font(.largeTitle.bold())
                            Text("输入电脑「设置 → 手机连接」中的私人地址。独立版首次通过 Tailscale 授权，随后自动连接。")
                                .foregroundStyle(.secondary)
                            TextField("粘贴电脑显示的私人 HTTPS 地址", text: $input)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .keyboardType(.URL)
                                .textFieldStyle(.roundedBorder)
                                .submitLabel(.go)
                                .onSubmit { connect() }
                            if invalid {
                                Text("请核对地址，应为电脑显示的 ts.net 私人 HTTPS 地址。").foregroundStyle(.red)
                            }
                            Button(action: connect) {
                                Text("连接训练台").frame(maxWidth: .infinity).padding(.vertical, 6)
                            }.buttonStyle(.borderedProminent).tint(green)
                            if PrivateHost(address) != nil {
                                Button("返回已保存的电脑") { editing = false; invalid = false }
                            }
                            Text("从电脑生成配对码，在下一页输入。连接信息仅由此应用保存，卸载或更换设备后可能需要重新配对。")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                        .padding(28).frame(maxWidth: 540)
                        .background(.white, in: RoundedRectangle(cornerRadius: 24))
                        .padding(24).padding(.top, 48)
                    }
                }
            }
        }
        .preferredColorScheme(.light)
        .tint(green)
    }

    private func connect() {
        guard let host = PrivateHost(input) else { invalid = true; return }
        invalid = false
        address = host.url.absoluteString
        editing = false
    }
}

struct SharedFile: Identifiable {
    let id = UUID()
    let url: URL
}

struct SaveSheet: UIViewControllerRepresentable {
    let file: URL
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [file], applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

@MainActor
struct LectureWindow: View {
    let host: PrivateHost
    let route: String
    let logout: () -> Void
    let edit: () -> Void
    @StateObject private var controller: BrowserController
    @State private var changing = false
    @State private var reloading = false

    init(host: PrivateHost, port: UInt16?, route: String, logout: @escaping () -> Void, edit: @escaping () -> Void) {
        self.route = route
        self.logout = logout
        self.host = host
        self.edit = edit
        _controller = StateObject(wrappedValue: BrowserController(host: host, port: port))
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 16) {
                Button { controller.back() } label: { Image(systemName: "chevron.backward") }
                    .accessibilityLabel("返回")
                Label("CML  ·  " + route, systemImage: "atom").font(.subheadline.bold())
                Spacer()
                if controller.waiting { ProgressView().controlSize(.small) }
                Menu {
                    Button("重新连接") { reloading = true }
                    Button("更换电脑") { changing = true }
                    #if CML_EMBEDDED
                    Button("退出本应用的私网", action: logout)
                    #endif
                } label: { Image(systemName: "ellipsis.circle").font(.title3) }
            }
            .padding(.horizontal, 18).frame(minHeight: 44)
            Divider()
            if let error = controller.error {
                Spacer()
                ContentUnavailableView {
                    Label("暂时无法连接", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error)
                } actions: {
                    Button("重新连接") { controller.connect() }.buttonStyle(.borderedProminent)
                    Button("更换电脑", action: edit)
                }
                Spacer()
            } else {
                StudyWebView(controller: controller)
            }
        }
        .onAppear { if !controller.requested { controller.connect() } }
        .alert("更换电脑？", isPresented: $changing) {
            Button("取消", role: .cancel) {}
            Button("核对地址", action: edit)
        } message: { Text("切换前请保存正在编辑的内容。新电脑需单独配对。") }
        .alert("重新载入训练台？", isPresented: $reloading) {
            Button("取消", role: .cancel) {}
            Button("重新连接") { controller.connect() }
        } message: { Text("请先保存未提交的内容。") }
        .alert("在系统浏览器中打开？", isPresented: Binding(
            get: { controller.external != nil },
            set: { if !$0 { controller.external = nil } }
        ), presenting: controller.external) { url in
            Button("取消", role: .cancel) {}
            Button("打开") { UIApplication.shared.open(url) }
        } message: { url in Text(url.host ?? "") }
        .sheet(item: $controller.shared, onDismiss: { controller.finishSharing() }) { item in
            SaveSheet(file: item.url)
        }
    }
}

@MainActor
struct StudyWebView: UIViewRepresentable {
    let controller: BrowserController
    func makeUIView(context: Context) -> WKWebView { controller.web }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
