import Foundation

struct PrivateHost: Equatable {
    let url: URL

    init?(_ value: String) {
        let raw = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty, raw.count <= 400, !raw.contains("\\") else { return nil }
        let text = raw.contains("://") ? raw : "https://" + raw
        guard !text.contains("@"), let c = URLComponents(string: text),
              c.scheme?.lowercased() == "https",
              c.user == nil, c.password == nil, c.query == nil,
              ["", "/", "/install", "/install/"].contains(c.percentEncodedPath),
              let host = c.host?.lowercased(),
              host.range(of: #"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ts\.net$"#, options: .regularExpression) != nil
        else { return nil }

        let port = c.port ?? 443
        guard port == 443 || (1024...65535).contains(port) else { return nil }
        var origin = URLComponents()
        origin.scheme = "https"
        origin.host = host
        origin.port = port == 443 ? nil : port
        origin.path = "/"
        guard let u = origin.url else { return nil }
        url = u
    }

    func owns(_ target: URL?) -> Bool {
        guard let u = target else { return false }
        return u.scheme?.lowercased() == "https" && u.user == nil && u.password == nil
            && u.host?.lowercased() == url.host && (u.port ?? 443) == (url.port ?? 443)
    }

    func canSave(_ target: URL?) -> Bool {
        guard let target, owns(target) else { return false }
        return ["/api/file/", "/api/export/", "/api/flow/", "/api/preview/"].contains {
            target.standardized.path.hasPrefix($0)
        }
    }
}
