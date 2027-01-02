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
    private let receipts = MedicalDocumentDeletionReceiptStore()

    init(fileManager: FileManager = .default, rootDirectory: URL? = nil) {
        self.fileManager = fileManager
        files = StagedProtectedFiles(
            storage: ProtectedFileDirectory(
                fileManager: fileManager,
                folder: .medicalDocuments,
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

    /// Compare-and-stage by exact byte identity: verifies the on-disk file matches
    /// `expectedContentHash` before hiding it behind the pending prefix, and mints a
    /// one-use receipt so restore/commit cannot affect a replaced incarnation.
    func stageIncarnation(_ sourceID: String, expectedContentHash: String) throws -> String {
        let id = try normalizedIdentifier(sourceID)
        guard Self.isValidContentHash(expectedContentHash) else {
            throw MedicalDocumentFileStoreFailure.incarnationMismatch
        }
        let root = try directory()
        let entries = try fileManager.contentsOfDirectory(atPath: root.path)
        let pendingPrefix = Self.pendingPrefix
        let hasPending = entries.contains { name in
            name.hasPrefix(pendingPrefix) && files.identity(String(name.dropFirst(pendingPrefix.count))) == id
        }
        guard !hasPending else { throw MedicalDocumentFileStoreFailure.cleanupFailed }
        let matching = entries.filter { !($0.hasPrefix(pendingPrefix) || $0.hasPrefix(Self.recoveryPrefix)) && files.identity($0) == id }
        guard matching.count <= 1 else { throw MedicalDocumentFileStoreFailure.corruptOriginal }
        guard let fileName = matching.first else {
            // An excluded original may be absent after a backup restore; record a no-op receipt.
            return receipts.mint(sourceID: id, expectedContentHash: expectedContentHash, pendingFileName: nil)
        }
        let originalURL = root.appendingPathComponent(fileName)
        let data = try Data(contentsOf: originalURL)
        guard Self.contentHash(data) == expectedContentHash else {
            throw MedicalDocumentFileStoreFailure.incarnationMismatch
        }
        let pendingName = pendingPrefix + fileName
        let pendingURL = root.appendingPathComponent(pendingName)
        try fileManager.moveItem(at: originalURL, to: pendingURL)
        do {
            try protect(pendingURL)
            // Re-verify after move to close any window where a concurrent write replaced the file.
            guard try Self.contentHash(Data(contentsOf: pendingURL)) == expectedContentHash else {
                throw MedicalDocumentFileStoreFailure.incarnationMismatch
            }
        } catch {
            try? fileManager.moveItem(at: pendingURL, to: originalURL)
            try? protect(originalURL)
            throw error
        }
        return receipts.mint(sourceID: id, expectedContentHash: expectedContentHash, pendingFileName: pendingName)
    }

    /// Consumes a one-use receipt and returns its staged file only if no replacement
    /// permanent file exists and the pending bytes still match the staged hash.
    func restoreIncarnation(receiptID: String) throws {
        guard let receipt = receipts.take(receiptID) else {
            throw MedicalDocumentFileStoreFailure.staleReceipt
        }
        guard let pendingName = receipt.pendingFileName else { return }
        let root = try directory()
        let pendingURL = root.appendingPathComponent(pendingName)
        let originalURL = root.appendingPathComponent(String(pendingName.dropFirst(Self.pendingPrefix.count)))
        guard fileManager.fileExists(atPath: pendingURL.path),
              !fileManager.fileExists(atPath: originalURL.path)
        else { throw MedicalDocumentFileStoreFailure.cleanupFailed }
        guard try Self.contentHash(Data(contentsOf: pendingURL)) == receipt.expectedContentHash else {
            throw MedicalDocumentFileStoreFailure.incarnationMismatch
        }
        try fileManager.moveItem(at: pendingURL, to: originalURL)
        do {
            try protect(originalURL)
        } catch {
            try? fileManager.moveItem(at: originalURL, to: pendingURL)
            throw error
        }
    }

    /// Consumes a one-use receipt and removes only the staged file whose hash matches.
    func commitIncarnation(receiptID: String) throws {
        guard let receipt = receipts.take(receiptID) else {
            throw MedicalDocumentFileStoreFailure.staleReceipt
        }
        guard let pendingName = receipt.pendingFileName else { return }
        let root = try directory()
        let pendingURL = root.appendingPathComponent(pendingName)
        guard fileManager.fileExists(atPath: pendingURL.path) else {
            throw MedicalDocumentFileStoreFailure.cleanupFailed
        }
        guard try Self.contentHash(Data(contentsOf: pendingURL)) == receipt.expectedContentHash else {
            throw MedicalDocumentFileStoreFailure.incarnationMismatch
        }
        do {
            try fileManager.removeItem(at: pendingURL)
        } catch {
            throw MedicalDocumentFileStoreFailure.cleanupFailed
        }
    }

    private static func isValidContentHash(_ value: String) -> Bool {
        guard value.hasPrefix("sha256:") else { return false }
        let hex = value.dropFirst(7)
        return hex.count == 64 && hex.allSatisfy { ("0" ... "9").contains($0) || ("a" ... "f").contains($0) }
    }

    private func normalizedExtension(_ value: String) throws -> String {
        let ext = value.lowercased()
        guard Self.supportedExtensions.contains(ext) else {
            throw MedicalDocumentFileStoreFailure.invalidIdentifier
        }
        return ext
    }
}

/// Thread-safe one-use receipt registry binding each staged file to its verified hash.
private final class MedicalDocumentDeletionReceiptStore {
    struct Receipt {
        let sourceID: String
        let expectedContentHash: String
        let pendingFileName: String?
    }

    private let lock = NSLock()
    private var entries: [String: Receipt] = [:]

    func mint(sourceID: String, expectedContentHash: String, pendingFileName: String?) -> String {
        let id = UUID().uuidString.lowercased()
        lock.lock()
        entries[id] = Receipt(sourceID: sourceID, expectedContentHash: expectedContentHash, pendingFileName: pendingFileName)
        lock.unlock()
        return id
    }

    func take(_ id: String) -> Receipt? {
        lock.lock()
        defer { lock.unlock() }
        return entries.removeValue(forKey: id)
    }
}
