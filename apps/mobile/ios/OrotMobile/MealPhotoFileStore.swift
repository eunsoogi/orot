import Foundation

/// Owns the protected meal photo compartment in `Application Support/MealPhotos`.
///
/// Each photo identifier (a lowercase UUID that is also the database row id) owns the
/// clean display copy `<id>.jpg`, the thumbnail `<id>.thumb.jpg`, and, once stamped, the
/// full and card derived JPEGs with the photo time drawn on them (`MealPhotoStampStore`).
/// Unlike medical documents, the display copy and thumbnail are deliberately eligible for
/// device backup, like recordings, so a restored device keeps the user's meal history; the
/// stamped copies are excluded because it is always rebuilt from the display copy. Every file
/// still requires `FileProtectionType.complete`, verified by reading the attribute back.
/// Directory, protection and the two-phase deletion (stage, then commit or restore, plus
/// `reconcile` after an interrupted save) come from the shared `ProtectedFileDirectory` and
/// `StagedProtectedFiles`. All variants follow every phase, and only the files of the given
/// identifier are ever touched. Paths and file names are never logged.
struct MealPhotoFileStore {
    enum Variant: CaseIterable {
        case display
        case thumbnail
        /// Derived copies are excluded from backup and may be absent at any time.
        case stamped
        case cardStamp
        case legacyStamp

        var suffix: String {
            switch self {
            case .display: ".jpg"
            case .thumbnail: ".thumb.jpg"
            case .stamped: ".capture-v2.jpg"
            case .cardStamp: ".card-stamp.jpg"
            case .legacyStamp: ".stamped.jpg"
            }
        }

        /// Only the rebuildable stamped variants stay out of device backup.
        var isExcludedFromBackup: Bool {
            self == .stamped || self == .cardStamp || self == .legacyStamp
        }

        var file: ProtectedFileVariant {
            ProtectedFileVariant(suffix: suffix, excludedFromBackup: isExcludedFromBackup, derived: isExcludedFromBackup)
        }
    }

    static let pendingPrefix = ProtectedFileNames.pendingPrefix
    static let recoveryPrefix = ProtectedFileNames.recoveryPrefix
    let fileManager: FileManager
    private let files: StagedProtectedFiles<MealPhotoFileStoreFailure>

    init(fileManager: FileManager = .default, rootDirectory: URL? = nil) {
        self.fileManager = fileManager
        files = StagedProtectedFiles(
            storage: ProtectedFileDirectory(
                fileManager: fileManager,
                name: "MealPhotos",
                excludedFromBackup: false,
                logLabel: "meal-photo-protection",
                rootOverride: rootDirectory,
            ),
            variants: Variant.allCases.map(\.file),
        )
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
        try files.stage(identifier)
    }

    /// Undo: returns staged variants to their permanent names without replacing any file.
    /// A staged stamped copy that meets a newer one is dropped, since both derive from the display copy.
    func restore(_ identifier: String) throws {
        try files.restore(identifier)
    }

    /// Confirms a staged deletion after its database rows were removed.
    func commit(_ identifier: String) throws {
        try files.commit(identifier)
    }

    /// Removes every permanent and staged file of an identifier, for example after a failed save.
    func discard(_ identifier: String) throws {
        try files.discard(identifier)
    }

    /// Startup recovery. Staged files of retained rows are restored (an unfinished
    /// deletion never committed its rows), while staged or permanent files without a
    /// retained row and interrupted recovery copies are removed. Only `<uuid>` plus a variant
    /// suffix is recognized, longest suffix first; other names are left alone.
    func reconcile(retainedIDs: [String]) throws {
        try files.reconcile(retainedIDs: retainedIDs)
    }

    /// Read-only lookup for display. It never creates or re-protects the compartment.
    func existingFileURL(_ identifier: String, _ variant: Variant) throws -> URL {
        let id = try normalizedIdentifier(identifier)
        let url = try originalDirectoryLocation().appendingPathComponent(id + variant.suffix)
        guard fileManager.fileExists(atPath: url.path) else { throw MealPhotoFileStoreFailure.fileMissing }
        return url
    }

    func fileURL(_ identifier: String, _ variant: Variant) throws -> URL {
        try files.fileURL(identifier, variant.file)
    }

    func originalDirectoryLocation() throws -> URL {
        try files.storage.location()
    }

    func directory() throws -> URL {
        try files.storage.prepared()
    }

    /// Applies complete protection and the requested backup setting, then reads both back.
    /// The display copy, thumbnail, and directory stay in device backup; only the stamped
    /// copy, rebuilt from the display copy on demand, is excluded.
    func protect(_ url: URL, excludedFromBackup: Bool = false) throws {
        try files.storage.protect(url, excludedFromBackup: excludedFromBackup)
    }

    func normalizedIdentifier(_ value: String) throws -> String {
        try files.storage.normalizedIdentifier(value)
    }

    func removeIfPresent(_ url: URL) throws {
        try files.storage.removeIfPresent(url)
    }
}
