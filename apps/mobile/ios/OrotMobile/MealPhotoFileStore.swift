import Foundation

/// Owns the protected meal photo compartment in `Application Support/MealPhotos`.
///
/// Each photo identifier (a lowercase UUID that is also the database row id) owns two
/// freshly rendered JPEG files: the display copy `<id>.jpg` and the thumbnail
/// `<id>.thumb.jpg`. Unlike medical documents, meal photos are deliberately eligible
/// for device backup, like recordings, so a restored device keeps the user's meal
/// history. Every file still requires `FileProtectionType.complete`, verified by reading
/// the attribute back. Deletion is two-phase (stage, then commit or restore) so the
/// app can offer undo, and `reconcile` removes files left without a database row after
/// an interrupted save. Paths and file names are never logged.
struct MealPhotoFileStore {
    enum Variant: CaseIterable {
        case display
        case thumbnail

        var suffix: String {
            switch self {
            case .display: ".jpg"
            case .thumbnail: ".thumb.jpg"
            }
        }
    }

    static let pendingPrefix = ".pending-delete-"
    static let recoveryPrefix = ".recovery-"
    let fileManager: FileManager
    private let rootOverride: URL?

    init(fileManager: FileManager = .default, rootDirectory: URL? = nil) {
        self.fileManager = fileManager
        rootOverride = rootDirectory
    }

    /// Writes both variants or neither. An existing identifier is never overwritten,
    /// because a database row may already reference its bytes.
    func store(display: Data, thumbnail: Data, id identifier: String) throws {
        let id = try normalizedIdentifier(identifier)
        guard !display.isEmpty, !thumbnail.isEmpty else { throw MealPhotoFileStoreFailure.invalidIdentifier }
        let targets = try Variant.allCases.map { try fileURL(id, $0) }
        guard targets.allSatisfy({ !fileManager.fileExists(atPath: $0.path) }) else {
            throw MealPhotoFileStoreFailure.duplicateIdentifier
        }
        do {
            for (variant, data) in [(Variant.display, display), (.thumbnail, thumbnail)] {
                let url = try fileURL(id, variant)
                try data.write(to: url, options: .atomic)
                try protect(url)
            }
        } catch {
            for url in targets {
                try? fileManager.removeItem(at: url)
            }
            throw error is MealPhotoFileStoreFailure ? error : MealPhotoFileStoreFailure.cleanupFailed
        }
    }

    /// Hides both variants behind the pending prefix while a deletion can still be undone.
    func stage(_ identifier: String) throws {
        let id = try normalizedIdentifier(identifier)
        var moved: [(pending: URL, original: URL)] = []
        do {
            for variant in Variant.allCases {
                let original = try fileURL(id, variant)
                guard fileManager.fileExists(atPath: original.path) else { continue }
                let pending = try pendingURL(id, variant)
                guard !fileManager.fileExists(atPath: pending.path) else {
                    throw MealPhotoFileStoreFailure.cleanupFailed
                }
                try fileManager.moveItem(at: original, to: pending)
                moved.append((pending, original))
                try protect(pending)
            }
        } catch {
            for item in moved.reversed() {
                try? fileManager.moveItem(at: item.pending, to: item.original)
                try? protect(item.original)
            }
            throw error is MealPhotoFileStoreFailure ? error : MealPhotoFileStoreFailure.cleanupFailed
        }
    }

    /// Undo: returns staged variants to their permanent names without replacing any file.
    func restore(_ identifier: String) throws {
        let id = try normalizedIdentifier(identifier)
        for variant in Variant.allCases {
            let pending = try pendingURL(id, variant)
            guard fileManager.fileExists(atPath: pending.path) else { continue }
            let original = try fileURL(id, variant)
            guard !fileManager.fileExists(atPath: original.path) else {
                throw MealPhotoFileStoreFailure.cleanupFailed
            }
            do {
                try fileManager.moveItem(at: pending, to: original)
            } catch {
                throw MealPhotoFileStoreFailure.cleanupFailed
            }
            try protect(original)
        }
    }

    /// Confirms a staged deletion after its database rows were removed.
    func commit(_ identifier: String) throws {
        let id = try normalizedIdentifier(identifier)
        try Variant.allCases.map { try pendingURL(id, $0) }.forEach(removeIfPresent)
    }

    /// Removes every permanent and staged file of an identifier, for example after a failed save.
    func discard(_ identifier: String) throws {
        let id = try normalizedIdentifier(identifier)
        for variant in Variant.allCases {
            try removeIfPresent(fileURL(id, variant))
            try removeIfPresent(pendingURL(id, variant))
        }
    }

    /// Startup recovery. Staged files of retained rows are restored (an unfinished
    /// deletion never committed its rows), while staged or permanent files without a
    /// retained row and interrupted recovery copies are removed. Unrecognized names are left alone.
    func reconcile(retainedIDs: [String]) throws {
        let retained = try Set(retainedIDs.map(normalizedIdentifier))
        let entries = try fileManager.contentsOfDirectory(
            at: directory(),
            includingPropertiesForKeys: [.isRegularFileKey],
            options: [],
        )
        var restoreIDs = Set<String>()
        for entry in entries {
            let name = entry.lastPathComponent
            if name.hasPrefix(Self.recoveryPrefix) {
                try removeIfPresent(entry)
            } else if name.hasPrefix(Self.pendingPrefix) {
                guard let id = Self.identity(String(name.dropFirst(Self.pendingPrefix.count))) else { continue }
                if retained.contains(id) {
                    restoreIDs.insert(id)
                } else {
                    try removeIfPresent(entry)
                }
            } else if let id = Self.identity(name), !retained.contains(id) {
                try removeIfPresent(entry)
            }
        }
        for id in restoreIDs.sorted() {
            try restore(id)
        }
    }

    /// Read-only lookup for display. It never creates or re-protects the compartment.
    func existingFileURL(_ identifier: String, _ variant: Variant) throws -> URL {
        let id = try normalizedIdentifier(identifier)
        let url = try originalDirectoryLocation().appendingPathComponent(id + variant.suffix)
        guard fileManager.fileExists(atPath: url.path) else { throw MealPhotoFileStoreFailure.fileMissing }
        return url
    }

    func fileURL(_ identifier: String, _ variant: Variant) throws -> URL {
        try directory().appendingPathComponent(identifier + variant.suffix)
    }

    private func pendingURL(_ identifier: String, _ variant: Variant) throws -> URL {
        try directory().appendingPathComponent(Self.pendingPrefix + identifier + variant.suffix)
    }

    func originalDirectoryLocation() throws -> URL {
        if let rootOverride {
            return rootOverride
        }
        guard let support = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { throw MealPhotoFileStoreFailure.directoryUnavailable }
        return support.appendingPathComponent("MealPhotos", isDirectory: true)
    }

    func directory() throws -> URL {
        let url = try originalDirectoryLocation()
        do {
            try fileManager.createDirectory(
                at: url,
                withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.complete],
            )
        } catch {
            throw MealPhotoFileStoreFailure.directoryUnavailable
        }
        try protect(url)
        return url
    }

    /// Applies complete protection and backup eligibility, then reads both back.
    /// Absent FileManager metadata (seen on Simulator volumes) may fall back to the URL
    /// value; a present but weaker value always fails closed.
    func protect(_ url: URL) throws {
        let raw: Any?
        do {
            try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
            raw = try fileManager.attributesOfItem(atPath: url.path)[.protectionKey]
            if raw == nil {
                try (url as NSURL).setResourceValue(URLFileProtection.complete.rawValue, forKey: .fileProtectionKey)
            }
        } catch {
            NSLog("meal-photo-protection: verification-failed")
            throw MealPhotoFileStoreFailure.fileProtectionUnavailable
        }
        let observed = try? URL(fileURLWithPath: url.path).resourceValues(forKeys: [.fileProtectionKey])
        let isProtected = raw == nil
            ? observed?.fileProtection == .complete
            : (raw as? FileProtectionType) == .complete
            && (observed?.fileProtection == nil || observed?.fileProtection == .complete)
        guard isProtected else {
            NSLog("meal-photo-protection: protected=0")
            throw MealPhotoFileStoreFailure.fileProtectionUnavailable
        }
        do {
            var mutableURL = url
            var values = URLResourceValues()
            values.isExcludedFromBackup = false
            try mutableURL.setResourceValues(values)
            let backup = try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey])
            guard backup.isExcludedFromBackup == false else { throw MealPhotoFileStoreFailure.backupEligibilityUnavailable }
        } catch {
            NSLog("meal-photo-protection: backup-eligible=0")
            throw MealPhotoFileStoreFailure.backupEligibilityUnavailable
        }
    }

    func normalizedIdentifier(_ value: String) throws -> String {
        guard let id = UUID(uuidString: value) else { throw MealPhotoFileStoreFailure.invalidIdentifier }
        return id.uuidString.lowercased()
    }

    /// Recognizes only `<uuid>.jpg` and `<uuid>.thumb.jpg`; the thumbnail suffix is checked first.
    private static func identity(_ name: String) -> String? {
        for variant in [Variant.thumbnail, .display] where name.hasSuffix(variant.suffix) {
            return UUID(uuidString: String(name.dropLast(variant.suffix.count)))?.uuidString.lowercased()
        }
        return nil
    }

    private func removeIfPresent(_ url: URL) throws {
        guard fileManager.fileExists(atPath: url.path) else { return }
        do {
            try fileManager.removeItem(at: url)
        } catch {
            throw MealPhotoFileStoreFailure.cleanupFailed
        }
    }
}
