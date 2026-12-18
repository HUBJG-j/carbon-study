import SwiftUI
import WebKit
import Network

@MainActor
final class BrowserController: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let host: PrivateHost
    let web: WKWebView
    private(set) var requested = false
    @Published var waiting = false
    @Published var error: String?
    @Published var external: URL?
    @Published var shared: SharedFile?
    private var destination: URL?
    private var downloadID: ObjectIdentifier?

    init(host: PrivateHost, port: UInt16?) {
        self.host = host
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        #if CML_EMBEDDED
        // Use the same private TLS path for pages, Fetch, uploads and WKDownload.
        let endpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port ?? 0) ?? .any)
        var tunnel = ProxyConfiguration(httpCONNECTProxy: endpoint, tlsOptions: nil)
        tunnel.allowFailover = false
        config.websiteDataStore.proxyConfigurations = [tunnel]
        #endif
        config.allowsInlineMediaPlayback = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.applicationNameForUserAgent = "CMLiPad/3.0.0"
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.isInspectable = false
    }

    func connect() {
        requested = true
        error = nil
        waiting = true
        web.load(URLRequest(url: host.url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 30))
    }

    func back() {
        guard host.owns(web.url) else { return }
        web.evaluateJavaScript("window.dispatchEvent(new Event('cml:back',{cancelable:true}))") { [weak self] result, _ in
            guard let self, (result as? Bool) != false, self.web.canGoBack else { return }
            self.web.goBack()
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.targetFrame?.isMainFrame == false && ["about:blank","about:srcdoc"].contains(url.absoluteString) {
            decisionHandler(.allow)
        } else if host.owns(url) {
            if action.shouldPerformDownload && host.canSave(url) {
                decisionHandler(.download)
            } else if action.targetFrame == nil {
                decisionHandler(.cancel)
                webView.load(action.request)
            } else {
                decisionHandler(.allow)
            }
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated && action.sourceFrame.isMainFrame
                && ["https", "http"].contains(url.scheme ?? "") && url.host != nil
                && url.user == nil && url.password == nil { external = url }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let target = response.response.url
        if response.isForMainFrame && !host.owns(target) { decisionHandler(.cancel); return }
        let http = response.response as? HTTPURLResponse
        let attachment = http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") == true
        if response.isForMainFrame && (http?.statusCode ?? 200) >= 400 {
            decisionHandler(.cancel)
            waiting = false
            error = "电脑返回错误，请核对私人地址或配对状态。"
        } else if attachment || !response.canShowMIMEType {
            decisionHandler(host.canSave(target) ? .download : .cancel)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { waiting = false }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError problem: Error) { failed(problem) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError problem: Error) { failed(problem) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        waiting = false
        error = "阅读进程已停止，请重新连接电脑。"
    }
    private func failed(_ problem: Error) {
        let e = problem as NSError
        guard !(e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled),
              !(e.domain == "WebKitErrorDomain" && e.code == 102) else { return }
        waiting = false
        error = "请检查 Tailscale 连接、地址与电脑运行状态。应用不会忽略证书错误。"
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(.cancel)
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        guard destination == nil, host.canSave(response.url) else { completionHandler(nil); return }
        let name = (suggestedFilename as NSString).lastPathComponent
        guard !name.isEmpty && name != "." && name != ".." else { completionHandler(nil); return }
        let base = FileManager.default.temporaryDirectory.appendingPathComponent("CML-" + UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: base, withIntermediateDirectories: false)
            let file = base.appendingPathComponent(name)
            guard file.deletingLastPathComponent().standardizedFileURL == base.standardizedFileURL else {
                completionHandler(nil);return
            }
            destination = file
            downloadID = ObjectIdentifier(download)
            completionHandler(file)
        } catch { completionHandler(nil) }
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard ObjectIdentifier(download) == downloadID, let file = destination else { return }
        shared = SharedFile(url: file)
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if ObjectIdentifier(download) == downloadID { finishSharing() }
    }
    func finishSharing() {
        defer { destination = nil; downloadID = nil }
        guard let file = destination else { return }
        let folder = file.deletingLastPathComponent()
        guard folder.lastPathComponent.hasPrefix("CML-"),
              folder.deletingLastPathComponent().standardizedFileURL == FileManager.default.temporaryDirectory.standardizedFileURL else { return }
        try? FileManager.default.removeItem(at: folder)
    }
}
