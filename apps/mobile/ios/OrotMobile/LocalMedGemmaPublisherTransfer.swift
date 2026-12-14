import Foundation

enum LocalMedGemmaTransferError: Error, Equatable {
    case accessRequired, invalidRedirect, invalidResponse, invalidSize, integrity, cancelled, file, transport
    case alreadyReceived, destinationUnavailable, storageFull
}

/// Network identity is fixed by Google's documented LiteRT distribution, never
/// accepted from React, a route parameter or a redirect's suggested filename.
struct LocalMedGemmaPublisherTransfer {
    static let repository = URL(string: "https://huggingface.co/litert-community/medgemma-2-e4b-it-litert-lm")!
    // Immutable HF repository revision from the official publisher metadata.
    // This is an address, not a separately supplied artifact checksum.
    static let revision = "077ef7b1dcf9f25bc846966d45fbe7f9264a3ddc"
    static let artifact = repository.appendingPathComponent("resolve/\(revision)/medgemma-2-e4b-it.litertlm")
    static let artifactBytes: Int64 = 4_692_606_976
    static let maximumBytes: Int64 = 6 * 1024 * 1024 * 1024
    private static let approvedRedirectHosts: Set<String> = [
        "cas-bridge.xethub.hf.co", "us.aws.cdn.hf.co", "us.gcp.cdn.hf.co",
        "cdn-lfs-us-1.hf.co", "cdn-lfs-eu-1.hf.co",
    ]

    private var cdn: URL?
    private var linkedLength: Int64?
    private var exactDigest: String?

    static func authorizedRequest(bearer: String?) throws -> URLRequest {
        guard let bearer, validTokenShape(bearer)
        else { throw LocalMedGemmaTransferError.accessRequired }
        var request = plainRequest(artifact)
        request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        return request
    }

    /// Syntax only. It does not attest access or validate the scope of the token.
    static func validTokenShape(_ token: String) -> Bool {
        guard token.hasPrefix("hf_"), (4 ... 512).contains(token.utf8.count) else { return false }
        return token.utf8.dropFirst(3).allSatisfy {
            (48 ... 57).contains($0) || (65 ... 90).contains($0) || (97 ... 122).contains($0) || $0 == 95 || $0 == 45
        }
    }

    private static func plainRequest(_ url: URL) -> URLRequest {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        return request
    }

    mutating func redirect(_ response: HTTPURLResponse, to destination: URL?) throws -> URLRequest {
        guard cdn == nil, response.url == Self.artifact,
              [302, 303, 307].contains(response.statusCode),
              let destination, destination.scheme == "https",
              destination.port == nil || destination.port == 443,
              destination.user == nil, destination.password == nil, destination.fragment == nil,
              let host = destination.host, Self.approvedRedirectHosts.contains(host),
              destination.query?.isEmpty == false
        else { throw LocalMedGemmaTransferError.invalidRedirect }

        if let commit = response.value(forHTTPHeaderField: "X-Repo-Commit"), commit != Self.revision {
            throw LocalMedGemmaTransferError.invalidRedirect
        }
        if let size = response.value(forHTTPHeaderField: "X-Linked-Size") {
            guard let length = Int64(size), length > 0, length <= Self.maximumBytes
            else { throw LocalMedGemmaTransferError.invalidSize }
            linkedLength = length
        }
        if let etag = response.value(forHTTPHeaderField: "X-Linked-ETag") {
            exactDigest = Self.optionalSHATag(etag)
        }
        cdn = destination
        // Construct a new request; never forward cookies, bearer, or referer.
        return Self.plainRequest(destination)
    }

    func receive(_ response: HTTPURLResponse) throws -> (length: Int64, digest: String?) {
        try LocalMedGemmaResponseMetadata.receive(
            response, expectedURL: cdn ?? Self.artifact, publisherURL: Self.artifact, revision: Self.revision,
            maximumBytes: Self.maximumBytes, linkedLength: linkedLength, exactDigest: exactDigest,
        )
    }

    private static func optionalSHATag(_ text: String) -> String? {
        let normalized = text.trimmingCharacters(in: CharacterSet(charactersIn: "\"")).lowercased()
        return normalized.utf8.count == 64 &&
            normalized.utf8.allSatisfy { (48 ... 57).contains($0) || (97 ... 102).contains($0) }
            ? normalized : nil
    }
}
