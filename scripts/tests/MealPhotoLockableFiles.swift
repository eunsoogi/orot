import Foundation
@testable import NativeSwiftRegressions

/// Refuses to protect the next photo file, as a locked device does, after its bytes were written.
/// Reports every other file as protected, also on a host that cannot protect files.
final class LockableFiles: FileManager, @unchecked Sendable {
    /// Whether this host lets the shipping store keep a photo with the protection above.
    static let canStore: Bool = {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-lock-probe-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MealPhotoFileStore(fileManager: LockableFiles(), rootDirectory: root)
        return (try? store.store(display: Data([1]), thumbnail: Data([1]), id: UUID().uuidString)) != nil
    }()

    /// Runs before the refusal is thrown, on the importing thread.
    var onRefusal: () -> Void = {}
    private var refused: String?
    private(set) var refusals = 0

    func refuse(_ suffix: String = ".jpg") {
        // Without a stored folder no photo file is reached, so the folder is refused instead.
        refused = Self.canStore ? suffix : ""
    }

    override func setAttributes(_ attributes: [FileAttributeKey: Any], ofItemAtPath path: String) throws {
        guard let suffix = refused, path.hasSuffix(suffix) else {
            try? super.setAttributes(attributes, ofItemAtPath: path)
            return
        }
        refused = nil
        refusals += 1
        onRefusal()
        throw CocoaError(.fileWriteNoPermission)
    }

    override func attributesOfItem(atPath path: String) throws -> [FileAttributeKey: Any] {
        var attributes = try super.attributesOfItem(atPath: path)
        attributes[.protectionKey] = FileProtectionType.complete
        return attributes
    }

    override func createDirectory(
        at url: URL, withIntermediateDirectories: Bool, attributes _: [FileAttributeKey: Any]?,
    ) throws {
        try super.createDirectory(at: url, withIntermediateDirectories: withIntermediateDirectories, attributes: nil)
    }
}
