import Foundation

/// Keeps imported originals under UUID-only names (`<uuid>.<ext>`) in
/// `Application Support/MedicalDocuments` with complete protection and no device backup
/// copy. Directory, protection and the two-phase deletion come from the shared
/// `ProtectedFileDirectory` and `StagedProtectedFiles`; the options below keep this store's
/// own behavior and bridge error codes.
struct MedicalDocumentFileStore {
    static let supportedExtensions: Set<String> = ["pdf", "txt", "jpg", "heic", "png"]
    static let pendingPrefix = ProtectedFileNames.pendingPrefix
    static let recoveryPrefix = ProtectedFileNames.recoveryPrefix
    private static let variants = supportedExtensions.sorted().map {
        ProtectedFileVariant(suffix: ".\($0)", excludedFromBackup: true, derived: false)
    }

    let fileManager: FileManager
    private let files: StagedProtectedFiles<MedicalDocumentFileStoreFailure>

    init(fileManager: FileManager = .default, rootDirectory: URL? = nil) {
        self.fileManager = fileManager
        files = StagedProtectedFiles(
            storage: ProtectedFileDirectory(
                fileManager: fileManager,
                name: "MedicalDocuments",
                excludedFromBackup: true,
                logLabel: "medical-document-protection",
                rootOverride: rootDirectory,
                creationFailure: .fileProtectionUnavailable,
            ),
            variants: Self.variants,
            options: .init(restoreRollsBackUnverifiedFile: true, rethrowsMoveErrors: true, suffixesIgnoreCase: true),
        )
    }

    func store(data: Data, identifier: String, fileExtension: String) throws {
        let id = try normalizedIdentifier(identifier)
        let ext = try normalizedExtension(fileExtension)
        let destination = try fileURL(id, ext)
        do {
            try data.write(to: destination, options: .atomic)
            try protect(destination)
        } catch MedicalDocumentFileStoreFailure.fileProtectionUnavailable {
            try? fileManager.removeItem(at: destination)
            throw MedicalDocumentFileStoreFailure.fileProtectionUnavailable
        } catch {
            try? fileManager.removeItem(at: destination)
            throw error
        }
    }

    /// Hides every original of a source behind the pending prefix while a deletion can still
    /// be undone. A failed move or protection check returns the already moved files.
    func stage(_ sourceID: String) throws {
        try files.stage(sourceID)
    }

    /// Undo. A file whose protection or backup exclusion cannot be verified goes back to its
    /// pending name, so an original never stays under its permanent name unverified.
    func restore(_ sourceID: String) throws {
        try files.restore(sourceID)
    }

    func commit(_ sourceID: String) throws {
        try files.commit(sourceID)
    }

    func discard(_ sourceID: String) throws {
        try files.discard(sourceID)
    }

    /// Crash recovery: restores the staged files of sources that still have database rows and
    /// removes staged or permanent originals without one and interrupted recovery copies. A
    /// failed restore does not stop the others; the first failure is reported after the pass.
    func reconcile(sourceIDs: [String]) throws {
        try files.reconcile(retainedIDs: sourceIDs)
    }

    func fileURL(_ identifier: String, _ fileExtension: String) throws -> URL {
        try directory().appendingPathComponent("\(identifier).\(fileExtension)")
    }

    /// Read-only consumers must not create or re-protect a missing compartment.
    func originalDirectoryLocation() throws -> URL {
        try files.storage.location()
    }

    /// A compartment that cannot be created reports `fileProtectionUnavailable`, like a failed check.
    func directory() throws -> URL {
        try files.storage.prepared()
    }

    /// Complete protection and exclusion from device backup, both read back. A failed
    /// exclusion also reports `fileProtectionUnavailable`: for medical documents it is part
    /// of the protection promise.
    func protect(_ url: URL) throws {
        try files.storage.protect(url)
    }

    func permanentFiles(for id: String) throws -> [URL] {
        try Self.variants
            .map { try files.fileURL(id, $0) }
            .filter { fileManager.fileExists(atPath: $0.path) }
    }

    func normalizedIdentifier(_ value: String) throws -> String {
        try files.storage.normalizedIdentifier(value)
    }

    private func normalizedExtension(_ value: String) throws -> String {
        let ext = value.lowercased()
        guard Self.supportedExtensions.contains(ext) else {
            throw MedicalDocumentFileStoreFailure.invalidIdentifier
        }
        return ext
    }
}
