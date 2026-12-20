import Darwin
import Foundation

/// Result of making sure one photo has a stamped copy for the requested key.
enum MealPhotoStampOutcome: Equatable {
    case ready(URL)
    /// The clean display copy is absent (lost, staged for deletion, or never stored).
    case missing
    case failed(MealPhotoImporter.Reason)
}

/// The stamped copy `<id>.capture-v2.jpg` and the record of what it shows.
///
/// The stamp key is an opaque string from the record layer that names everything drawn: the
/// photo capture/import time, its UTC offset, the app language, and the stamp format version. It is stored as
/// an extended attribute of the stamped file, so freshness is a byte comparison without
/// decoding the image, the record moves with the file through stage and restore, and a file
/// without a matching key is treated as stale and never returned. A stamped copy is written
/// beside the display copy under the recovery prefix, keyed, protected, excluded from device
/// backup, and then renamed over the old copy in one step; an interrupted write leaves only a
/// recovery file that `reconcile` removes. The key and the text are never logged.
extension MealPhotoFileStore {
    static let stampKeyAttribute = "com.orot.meal-photo.stamp-key"
    static let maxStampKeyBytes = 512

    /// Returns the existing stamped copy when it was drawn for `key`, or makes a new one from
    /// the display copy. Nothing is drawn while the display copy is absent.
    func ensureStamped(_ identifier: String, text: String, key: String) -> MealPhotoStampOutcome {
        do {
            let id = try normalizedIdentifier(identifier)
            guard let display = try? existingFileURL(id, .display) else { return .missing }
            if let fresh = try freshStampedFileURL(id, key: key) {
                return .ready(fresh)
            }
            let stamped = try MealPhotoStamper.stamp(Data(contentsOf: display), text: text)
            let current = try writeStamped(stamped, id: id, key: key)
            if let legacy = try? existingFileURL(id, .legacyStamp) {
                try? removeIfPresent(legacy)
            }
            return .ready(current)
        } catch MealPhotoFileStoreFailure.fileMissing {
            return .missing
        } catch {
            return .failed(MealPhotoImporter.reason(for: error))
        }
    }

    /// The stamped copy only when its recorded key equals `key`; stale or unkeyed copies are nil.
    func freshStampedFileURL(_ identifier: String, key: String, variant: Variant = .stamped) throws -> URL? {
        let id = try normalizedIdentifier(identifier)
        let keyBytes = try validatedKey(key)
        guard let url = try? existingFileURL(id, variant) else { return nil }
        return Self.readStampKey(url) == keyBytes ? url : nil
    }

    /// Replaces the stamped copy atomically. The display copy must still exist, so a photo
    /// staged for deletion or already removed never gains a new stamped copy.
    func writeStamped(_ data: Data, id identifier: String, key: String, variant: Variant = .stamped) throws -> URL {
        let id = try normalizedIdentifier(identifier)
        let keyBytes = try validatedKey(key)
        guard variant == .stamped || variant == .cardStamp else { throw MealPhotoFileStoreFailure.invalidIdentifier }
        guard !data.isEmpty else { throw MealPhotoStamper.Failure.renderFailed }
        _ = try existingFileURL(id, .display)
        let target = try fileURL(id, variant)
        let partial = try directory().appendingPathComponent(Self.recoveryPrefix + id + variant.suffix)
        try removeIfPresent(partial)
        do {
            try data.write(to: partial, options: [.atomic, .completeFileProtection])
            try Self.writeStampKey(keyBytes, to: partial)
            try protect(partial, excludedFromBackup: true)
            guard rename(partial.path, target.path) == 0 else { throw MealPhotoFileStoreFailure.cleanupFailed }
            try protect(target, excludedFromBackup: true)
        } catch {
            try? removeIfPresent(partial)
            throw error
        }
        return target
    }

    private func validatedKey(_ key: String) throws -> Data {
        let bytes = Data(key.utf8)
        guard !bytes.isEmpty, bytes.count <= Self.maxStampKeyBytes else { throw MealPhotoFileStoreFailure.invalidIdentifier }
        return bytes
    }

    private static func writeStampKey(_ key: Data, to url: URL) throws {
        let status = key.withUnsafeBytes { buffer in
            setxattr(url.path, stampKeyAttribute, buffer.baseAddress, buffer.count, 0, 0)
        }
        guard status == 0 else { throw MealPhotoFileStoreFailure.cleanupFailed }
    }

    static func readStampKey(_ url: URL) -> Data? {
        let size = getxattr(url.path, stampKeyAttribute, nil, 0, 0, 0)
        guard size > 0, size <= maxStampKeyBytes else { return nil }
        var buffer = Data(count: size)
        let read = buffer.withUnsafeMutableBytes { getxattr(url.path, stampKeyAttribute, $0.baseAddress, size, 0, 0) }
        return read == size ? buffer : nil
    }
}
