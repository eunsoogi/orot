import CoreGraphics
import Foundation

/// One explicitly selected item. The adapter must bind all operations to that
/// same item and its live owner. Only validated bytes may enter the local draft.
protocol ConversationFileScope {
    func selectedSize() throws -> Int
    func begin() -> Bool
    func end()
    func isCurrent() -> Bool
    /// Read only a local regular file, under coordination. Stop at EOF or the
    /// supplied byte count, whichever comes first. Never hydrate a remote item.
    func readPrefix(upTo byteCount: Int) throws -> Data
}

enum ConversationFileValidation {
    enum Failure: Error, Equatable {
        case unsupportedType, invalidSize, unavailable, invalidContent
    }

    /// Limits belong to the approved caller policy. This check is not a send grant.
    static func validate(
        fileExtension: String,
        mediaType: String,
        maximumBytes: Int,
        scope: any ConversationFileScope,
    ) throws -> Data {
        let pdf: Bool
        switch (fileExtension.lowercased(), mediaType.lowercased()) {
        case ("pdf", "application/pdf"): pdf = true
        case ("txt", "text/plain"): pdf = false
        default: throw Failure.unsupportedType
        }
        let data = try snapshot(scope, maximumBytes: maximumBytes)
        let signature = Data("%PDF-".utf8)
        if pdf {
            guard data.starts(with: signature),
                  data.range(of: Data("%%EOF".utf8), options: .backwards) != nil,
                  let provider = CGDataProvider(data: data as CFData),
                  let document = CGPDFDocument(provider),
                  document.isUnlocked, document.numberOfPages > 0,
                  document.page(at: 1) != nil
            else { throw Failure.invalidContent }
        } else {
            let padding = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))
            guard let text = String(data: data, encoding: .utf8),
                  !text.utf8.contains(0),
                  !text.trimmingCharacters(in: padding).hasPrefix("%PDF-")
            else { throw Failure.invalidContent }
        }
        guard scope.isCurrent() else { throw Failure.unavailable }
        return data
    }

    private static func snapshot(_ scope: any ConversationFileScope, maximumBytes: Int) throws -> Data {
        guard maximumBytes > 0 else { throw Failure.invalidSize }
        guard scope.isCurrent(), scope.begin() else { throw Failure.unavailable }
        defer { scope.end() }
        guard scope.isCurrent(), let expectedBytes = try? scope.selectedSize() else { throw Failure.unavailable }
        // A spare byte distinguishes a complete file from a truncated prefix.
        guard expectedBytes > 0, expectedBytes <= maximumBytes, expectedBytes < Int.max else {
            throw Failure.invalidSize
        }
        guard scope.isCurrent(),
              let bytes = try? scope.readPrefix(upTo: expectedBytes + 1),
              scope.isCurrent()
        else { throw Failure.unavailable }
        guard bytes.count == expectedBytes else { throw Failure.invalidSize }
        return bytes
    }
}
