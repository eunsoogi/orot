import Foundation

/// A private, temporary, encrypted file-set copy for stock SQLCipher recovery.
/// Uses the existing protected directory owner. No existing database or
/// original sidecar is ever passed to this compartment's cleanup.
@objc(OrotCanonicalRecoveryScratch)
final class CanonicalRecoveryScratch: NSObject {
    private enum Failure: ProtectedFileFailure {
        case directoryUnavailable
        case invalidIdentifier
        case fileProtectionUnavailable
        case backupEligibilityUnavailable
        case cleanupFailed
    }

    private let storage: ProtectedFileDirectory<Failure>
    private let directory: URL
    @objc let readyForCopy: Bool

    private init(storage: ProtectedFileDirectory<Failure>, directory: URL, readyForCopy: Bool) {
        self.storage = storage
        self.directory = directory
        self.readyForCopy = readyForCopy
        super.init()
    }

    @objc var databasePath: String {
        directory.appendingPathComponent("database.db").path
    }

    /// Uses a new owner directory on each dirty-database recovery. The
    /// ProtectedFileDirectory owner applies and reads back Complete protection
    /// and backup exclusion before the encrypted files can be copied.
    @objc static func prepare() -> CanonicalRecoveryScratch? {
        let fileManager = FileManager.default
        let root = fileManager.temporaryDirectory
            .appendingPathComponent("orot-database-recovery-\(UUID().uuidString)", isDirectory: true)
        let storage = ProtectedFileDirectory<Failure>(
            fileManager: fileManager,
            folder: .temporaryContents,
            excludedFromBackup: true,
            logLabel: "canonical-database-recovery",
            rootOverride: root,
        )
        do {
            let directory = try storage.prepared()
            return CanonicalRecoveryScratch(storage: storage, directory: directory, readyForCopy: true)
        } catch {
            do {
                try storage.removeIfPresent(root)
                return nil
            } catch {
                return CanonicalRecoveryScratch(storage: storage, directory: root, readyForCopy: false)
            }
        }
    }

    /// Called after the public file-copy API and before the scratch SQLite
    /// open. The main file must exist; sidecars are optional.
    @objc func protectCopiedFiles() -> Bool {
        do {
            for suffix in ["", "-wal", "-journal"] {
                let file = URL(fileURLWithPath: databasePath + suffix)
                if !storage.fileManager.fileExists(atPath: file.path) {
                    if suffix.isEmpty {
                        return false
                    }
                    continue
                }
                try storage.protect(file)
            }
            return true
        } catch {
            return false
        }
    }

    /// The native owner calls this only after physical SQLite close. Scratch
    /// cleanup never deletes or renames the original database file set.
    @objc func removeAfterClose() -> Bool {
        do {
            try storage.removeIfPresent(directory)
            return true
        } catch {
            return false
        }
    }
}
