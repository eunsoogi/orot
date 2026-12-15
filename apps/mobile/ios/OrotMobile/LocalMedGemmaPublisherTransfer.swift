import Foundation

enum LocalMedGemmaTransferError: Error, Equatable {
    case accessRequired, invalidRedirect, invalidResponse, invalidSize, integrity, cancelled, file, transport
    case alreadyReceived, destinationUnavailable, storageFull
}

/// Closed native distribution input from the signed app, never from React or a redirect.
/// The release operator must have rights to supply this immutable artifact.
enum LocalMedGemmaPublisherTransfer {
    static let revision = "077ef7b1dcf9f25bc846966d45fbe7f9264a3ddc"
    static let artifactBytes: Int64 = 4_692_606_976
    static let maximumBytes: Int64 = 6 * 1024 * 1024 * 1024
    static let configuredArtifact = artifactURL(
        Bundle.main.object(forInfoDictionaryKey: "OrotMedGemmaModelDownloadURL") as? String,
    )

    static func artifactURL(_ raw: String?) -> URL? {
        guard let raw, raw == raw.trimmingCharacters(in: .whitespacesAndNewlines),
              let parts = URLComponents(string: raw),
              parts.scheme == "https", let host = parts.host, !host.isEmpty,
              parts.port == nil || parts.port == 443, parts.user == nil, parts.password == nil,
              parts.percentEncodedQuery == nil, parts.percentEncodedFragment == nil,
              parts.percentEncodedPath == "/\(revision)/medgemma-2-e4b-it.litertlm"
        else { return nil }
        return parts.url
    }

    static func request(_ artifact: URL) -> URLRequest {
        var request = URLRequest(url: artifact, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        return request
    }
}
