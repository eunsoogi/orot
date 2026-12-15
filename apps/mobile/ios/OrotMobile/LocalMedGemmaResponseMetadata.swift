import Foundation

/// Validates only the exact admitted artifact response. A publisher SHA-256 is
/// optional; the existing local seal still verifies the received bytes.
enum LocalMedGemmaResponseMetadata {
    static func receive(
        _ response: HTTPURLResponse, expectedURL: URL,
        maximumBytes: Int64, requiresPublisherGrant: Bool = true,
    ) throws -> (length: Int64, digest: String?) {
        guard response.url == expectedURL else { throw LocalMedGemmaTransferError.invalidResponse }
        if requiresPublisherGrant, [401, 403].contains(response.statusCode) {
            throw LocalMedGemmaTransferError.accessRequired
        }
        guard response.statusCode == 200,
              response.value(forHTTPHeaderField: "Content-Range") == nil,
              (response.value(forHTTPHeaderField: "Content-Encoding") ?? "identity").lowercased() == "identity",
              ["application/octet-stream", "binary/octet-stream"].contains(response.mimeType ?? "")
        else { throw LocalMedGemmaTransferError.invalidResponse }

        let length = response.expectedContentLength
        guard length > 0, length <= maximumBytes else { throw LocalMedGemmaTransferError.invalidSize }
        let digest = response.value(forHTTPHeaderField: "X-Content-SHA256")?.lowercased()
        if let digest {
            guard digest.utf8.count == 64,
                  digest.utf8.allSatisfy({ (48 ... 57).contains($0) || (97 ... 102).contains($0) })
            else { throw LocalMedGemmaTransferError.integrity }
        }
        return (length, digest)
    }
}
