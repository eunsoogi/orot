import Foundation

/// Validates only final response metadata. It cannot request a transfer or issue a receipt.
enum LocalMedGemmaResponseMetadata {
    static func receive(
        _ response: HTTPURLResponse, expectedURL: URL, publisherURL: URL, revision: String,
        maximumBytes: Int64, linkedLength: Int64?, exactDigest: String?,
    ) throws -> (length: Int64, digest: String?) {
        if [401, 403].contains(response.statusCode) {
            throw LocalMedGemmaTransferError.accessRequired
        }
        guard response.url == expectedURL, response.statusCode == 200,
              response.value(forHTTPHeaderField: "Content-Range") == nil,
              (response.value(forHTTPHeaderField: "Content-Encoding") ?? "identity").lowercased() == "identity",
              ["application/octet-stream", "binary/octet-stream"].contains(response.mimeType ?? "")
        else { throw LocalMedGemmaTransferError.invalidResponse }

        if response.url == publisherURL,
           let commit = response.value(forHTTPHeaderField: "X-Repo-Commit"), commit != revision
        {
            throw LocalMedGemmaTransferError.invalidResponse
        }
        let length = response.expectedContentLength
        guard length > 0, length <= maximumBytes, linkedLength == nil || linkedLength == length
        else { throw LocalMedGemmaTransferError.invalidSize }
        return (length, exactDigest)
    }
}
