import Foundation

enum LocalMedGemmaTransferError: Error, Equatable {
    case accessRequired, invalidRedirect, invalidResponse, invalidSize, integrity, cancelled, file, transport
    case alreadyReceived, destinationUnavailable, storageFull
}

/// The publisher's immutable HF artifact. No origin, revision, or redirect can be selected by React.
enum LocalMedGemmaPublisherTransfer {
    static let repository = "litert-community/medgemma-2-e4b-it-litert-lm"
    static let revision = "077ef7b1dcf9f25bc846966d45fbe7f9264a3ddc"
    static let artifactBytes: Int64 = 4_692_606_976
    static let maximumBytes: Int64 = 6 * 1024 * 1024 * 1024
    private static let filename = "medgemma-2-e4b-it.litertlm"
    private static let cdnHosts: Set<String> = [
        "cas-bridge.xethub.hf.co",
        "cdn-lfs.hf.co", "cdn-lfs-us-1.hf.co", "cdn-lfs-eu-1.hf.co",
        "us.aws.cdn.hf.co", "us.gcp.cdn.hf.co",
    ]

    static let artifact = URL(
        string: "https://huggingface.co/\(repository)/resolve/\(revision)/\(filename)",
    )

    private static func httpsParts(_ url: URL) -> URLComponents? {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "https", let host = parts.host, !host.isEmpty,
              parts.port == nil || parts.port == 443, parts.user == nil, parts.password == nil,
              parts.percentEncodedFragment == nil
        else { return nil }
        return parts
    }

    static func authorizedRequest(_ accessToken: String) throws -> URLRequest {
        let token = accessToken.utf8
        guard !token.isEmpty, token.count <= 8192, token.allSatisfy({
            (65 ... 90).contains($0) || (97 ... 122).contains($0) || (48 ... 57).contains($0) ||
                "-._~+/=".utf8.contains($0)
        })
        else { throw LocalMedGemmaTransferError.accessRequired }
        guard let artifact else { throw LocalMedGemmaTransferError.invalidResponse }
        var request = plainRequest(artifact)
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        return request
    }

    /// Accept only the publisher's first redirect to a signed direct-download CDN. Rebuild GET
    /// from the URL alone, so no authorization, cookies or other headers cross origins.
    static func redirectRequest(from response: HTTPURLResponse, to target: URL) -> URLRequest? {
        guard response.url == artifact, [302, 303, 307, 308].contains(response.statusCode),
              let parts = httpsParts(target), let host = parts.host, cdnHosts.contains(host),
              parts.percentEncodedPath.count > 1, let query = parts.percentEncodedQuery, !query.isEmpty
        else { return nil }
        return plainRequest(target)
    }

    private static func plainRequest(_ url: URL) -> URLRequest {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        return request
    }

    #if OROT_MEDGEMMA_SYNTHETIC_RT
        static func fixtureRequest(_ raw: String) -> URLRequest? {
            guard raw == raw.trimmingCharacters(in: .whitespacesAndNewlines), let url = URL(string: raw),
                  let parts = httpsParts(url), parts.percentEncodedQuery == nil,
                  parts.percentEncodedPath == "/\(revision)/\(filename)"
            else { return nil }
            return plainRequest(url)
        }
    #endif
}
