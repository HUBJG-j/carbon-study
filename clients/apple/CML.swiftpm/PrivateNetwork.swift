import SwiftUI
import Foundation
import UIKit
import Network
import WebKit

// The rapid Swift Playground preview has no linked native library. Only the
// device IPA is built with CML_EMBEDDED. The two modes are never interchanged
// when a network request fails.
private struct NodeState: Decodable, Sendable {
    let state: String
    var login: String?
    var port: UInt16?
    var path: String?
}

#if CML_EMBEDDED
private actor NodeWorker {
    static let shared = NodeWorker()

    func request(_ action: String, _ target: String) -> NodeState {
        let fm = FileManager.default
        do {
            var dir = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                 appropriateFor: nil, create: true).appendingPathComponent("private-network", isDirectory: true)
            try fm.createDirectory(at: dir, withIntermediateDirectories: true,
                                   attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try dir.setResourceValues(values)
            guard let raw = CMLNetwork(action, dir.path, target) else { return NodeState(state: "failed") }
            defer { CMLFree(raw) }
            return try JSONDecoder().decode(NodeState.self, from: Data(String(cString: raw).utf8))
        } catch {
            return NodeState(state: "failed")
        }
    }
}
#endif

@MainActor
final class PrivateNetwork: ObservableObject {
    @Published private(set) var port: UInt16?
    @Published private(set) var message = "正在连接私人网络…"
    @Published private(set) var auth: URL?
    @Published private(set) var ready = false
    @Published private(set) var retry = false
    @Published private(set) var pathName = "私人网络"
    private var generation = UUID()
    private var monitor: NWPathMonitor?
    private var target = ""
    private var worker: Task<Void, Never>?
    private var lastWake = Date.distantPast

    func connect(_ host: PrivateHost, renew: Bool = false) {
        #if CML_EMBEDDED
        guard let name = host.url.host else { return }
        let dest = name + ":" + String(host.url.port ?? 443)
        target = dest
        generation = UUID()
        let key = generation
        worker?.cancel()
        retry = false
        auth = nil
        message = "正在连接私人网络…"
        if monitor == nil {
            let m = NWPathMonitor()
            monitor = m
            m.pathUpdateHandler = { [weak self] _ in Task { @MainActor in self?.wake() } }
            m.start(queue: DispatchQueue(label: "study.network.path"))
        }
        worker = Task { [weak self] in
            var command = renew ? "reauth" : "start"
            var tries = 0
            while !Task.isCancelled {
                let result = await NodeWorker.shared.request(command, dest)
                guard !Task.isCancelled, let self, self.generation == key else { return }
                self.consume(result)
                if self.retry { return }
                command = "check"
                tries += 1
                if !self.ready && tries > 45 { self.retry = true }
                do { try await Task.sleep(nanoseconds: self.ready ? 12_000_000_000 : 1_600_000_000) } catch { return }
            }
        }
        #else
        ready = true
        pathName = "预览版 · 系统网络"
        #endif
    }

    private func consume(_ status: NodeState) {
        auth = nil
        ready = false
        switch status.state {
        case "ready":
            guard let p = status.port, p > 0 else { message = "私网接口未就绪"; retry = true; return }
            port = p
            ready = true
            retry = false
            pathName = status.path == "direct" ? "点对点连接" : status.path == "relay" ? "加密中转" : "私人连接"
            message = ""
        case "authorize":
            if let link = status.login, let url = URL(string: link), url.scheme == "https",
               url.host == "login.tailscale.com", url.user == nil, url.password == nil, url.port == nil {
                auth = url
                message = "首次使用请在 Tailscale 官方页面授权本应用，完成后返回这里。无需关闭其他 VPN。"
            } else { message = "未取得可验证的登录地址"; retry = true }
        case "approval": message = "请在你的 Tailscale 管理页批准此设备，再回到训练台。"
        case "no-peer": message = "已进入私网，尚未发现这台电脑。请核对私人地址和所属网络。"
        case "connecting": message = "正在连接私人网络…"
        default: message = "私网暂时未连接，请核对网络后重试。"; retry = true
        }
    }

    func wake() {
        #if CML_EMBEDDED
        guard !target.isEmpty, Date().timeIntervalSince(lastWake) > 4 else { return }
        lastWake = Date()
        let dst = target, key = generation
        Task { [weak self] in
            let state = await NodeWorker.shared.request("wake", dst)
            guard let self, key == self.generation else { return }
            self.consume(state)
        }
        #endif
    }
    func stop() {
        generation = UUID()
        worker?.cancel()
        monitor?.cancel()
        monitor = nil
        target = ""
    }
    func logout() async -> Bool {
        #if CML_EMBEDDED
        let state = await NodeWorker.shared.request("logout",target)
        guard state.state == "stopped" else {
            message = "未能确认退出，请重新联网后再试。"
            return false
        }
        #endif
        stop()
        port = nil
        ready = false
        auth = nil
        return true
    }
}

@MainActor
struct PrivateStudy: View {
    let host: PrivateHost
    let edit: () -> Void
    @StateObject private var network = PrivateNetwork()
    @Environment(\.scenePhase) private var phase
    @State private var showLogout = false
    @State private var logoutFailed = false
    @State private var opened = false

    var body: some View {
        VStack(spacing: 0) {
            if !network.ready {
                VStack(spacing: 14) {
                    if !opened {
                        Image(systemName: "atom").font(.largeTitle).foregroundStyle(Color.green)
                        Text("连接你的训练台").font(.title.bold())
                    }
                    Text(network.message).multilineTextAlignment(.center).foregroundStyle(.secondary)
                    if let url = network.auth {
                        Button("登录 Tailscale") { UIApplication.shared.open(url) }.buttonStyle(.borderedProminent)
                    } else if !network.retry { ProgressView() }
                    HStack {
                        if network.retry || network.auth != nil {
                            Button("重新连接") { network.connect(host, renew: network.auth != nil) }
                        }
                        if !opened { Button("更换电脑", action: edit) }
                        if !opened && network.auth == nil { Button("退出私网") { showLogout = true } }
                    }
                }.padding(20)
            }
            if network.ready || opened {
                LectureWindow(host: host, port: network.port, route: network.pathName, logout: {showLogout=true}, edit: edit)
                    .onAppear { opened = true }
            }
        }
        .onAppear { network.connect(host) }
        .onDisappear { network.stop() }
        .onChange(of: phase) { _, new in if new == .active { network.wake() } }
        .alert("退出本应用的 Tailscale？", isPresented: $showLogout) {
            Button("取消", role: .cancel) {}
            Button("退出", role: .destructive) { Task {
                if await network.logout() { edit() } else { logoutFailed = true }
            } }
        } message: { Text("请先保存输入。只断开此应用的私网身份，电脑里的课程不受影响。") }
        .alert("未能确认退出，请联网后重试。", isPresented: $logoutFailed) { Button("知道了") {} }
    }
}
