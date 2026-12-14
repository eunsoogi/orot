import Foundation

/// Owns the protected meal photo compartment in `Application Support/MealPhotos`.
///
/// Each photo identifier (a lowercase UUID that is also the database row id) owns the
/// clean display copy `<id>.jpg`, the thumbnail `<id>.thumb.jpg`, and, once stamped, the
/// derived copy `<id>.capture-v2.jpg` with the photo time drawn on it (`MealPhotoStampStore`).
/// Unlike medical documents, the display copy and thumbnail are deliberately eligible for
/// device backup, like recordings, so a restored device keeps the user's meal history; the
/// stamped copy is excluded because it is always rebuilt from the display copy. Every file
/// still requires `FileProtectionType.complete`, verified by reading the attribute back.
/// Deletion is two-phase (stage, then commit or restore) so the app can offer undo, and
/// `reconcile` removes files left without a database row after an interrupted save. All
/// variants follow every phase, and only the files of the given identifier are ever
/// touched. Paths and file names are never logged.
struct MealPhotoFileStore {
    enum Variant: CaseIterable {
        case display
        case thumbnail
        /// Derived copies are excluded from backup and may be absent at any time.
        case stamped
        case legacyStamp

        var suffix: String {
            switch self {
            case .display: ".jpg"
            case .thumbnail: ".thumb.jpg"
            case .stamped: ".capture-v2.jpg"
            case .legacyStamp: ".stamped.jpg"
            }
        }

        /// Only the rebuildable stamped copy stays out of device backup.
        var isExcludedFromBackup: Bool {
            self == .stamped || self == .legacyStamp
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

    /// Writes the display copy and thumbnail or neither; the stamped copy comes later. An existing identifier is never overwritten,
    /// because a database row may already reference its bytes.
    func store(display: Data, thumbnail: Data, id identifier: String) throws {
        let id = try normalizedIdentifier(identifier)
        guard !display.isEmpty, !thumbnail.isEmpty else { throw MealPhotoFileStoreFailure.invalidIdentifier }
        let targets = try [Variant.display, .thumbnail].map { try fileURL(id, $0) }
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

    /// Hides all variants behind the pending prefix while a deletion can still be undone.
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
                try protect(pending, excludedFromBackup: variant.isExcludedFromBackup)
            }
        } catch {
            for item in moved.reversed() {
                try? fileManager.moveItem(at: item.pending, to: item.original)
                try? protect(item.original, excludedFromBackup: Variant.allCases.contains { $0.isExcludedFromBackup && item.original.lastPathComponent.hasSuffix($0.suffix) })
            }
            throw error is MealPhotoFileStoreFailure ? error : MealPhotoFileStoreFailure.cleanupFailed
        }
    }

    /// Undo: returns staged variants to their permanent names without replacing any file.
    /// A staged stamped copy that meets a newer one is dropped, since both derive from the display copy.
    func restore(_ identifier: String) throws {
        let id = try normalizedIdentifier(identifier)
        for variant in Variant.allCases {
            let pending = try pendingURL(id, variant)
            guard fileManager.fileExists(atPath: pending.path) else { continue }
            let original = try fileURL(id, variant)
            if variant.isExcludedFromBackup, fileManager.fileExists(atPath: original.path) {
                try removeIfPresent(pending)
                continue
            }
            guard !fileManager.fileExists(atPath: original.path) else {
                throw MealPhotoFileStoreFailure.cleanupFailed
            }
            do {
                try fileManager.moveItem(at: pending, to: original)
            } catch {
                throw MealPhotoFileStoreFailure.cleanupFailed
            }
            try protect(original, excludedFromBackup: variant.isExcludedFromBackup)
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
        var firstRestoreError: Error?
        for id in restoreIDs.sorted() {
            do {
                try restore(id)
            } catch {
                // Another retained photo may still be recoverable. Keep the
                // failed staged copy and report the failure after the pass.
                if firstRestoreError == nil {
                    firstRestoreError = error
                }
            }
        }
        if let firstRestoreError {
            throw firstRestoreError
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

    func normalizedIdentifier(_ value: String) throws -> String {
        guard let id = UUID(uuidString: value) else { throw MealPhotoFileStoreFailure.invalidIdentifier }
        return id.uuidString.lowercased()
    }

    /// Recognizes only `<uuid>.capture-v2.jpg`, `<uuid>.stamped.jpg`, `<uuid>.thumb.jpg`, and
    /// `<uuid>.jpg`. The longer suffixes are checked first, so derived and thumbnail variants
    /// never read as an unknown `.jpg` name.
    static func identity(_ name: String) -> String? {
        for variant in [Variant.stamped, .legacyStamp, .thumbnail, .display] where name.hasSuffix(variant.suffix) {
            return UUID(uuidString: String(name.dropLast(variant.suffix.count)))?.uuidString.lowercased()
        }
        return nil
    }

    func removeIfPresent(_ url: URL) throws {
        guard fileManager.fileExists(atPath: url.path) else { return }
        do {
            try fileManager.removeItem(at: url)
        } catch {
            throw MealPhotoFileStoreFailure.cleanupFailed
        }
    }
}
