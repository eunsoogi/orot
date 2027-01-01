import Foundation

/// The errors one export feature reports for the shared temporary folder rules.
struct ProtectedExportFolderFailures {
    let busy: Error
    let backupExclusionNotApplied: Error
    let cleanupFailed: Error
}

/// One temporary export folder under the app's temporary directory, shared by recording and
/// meal photo exports. Each export gets its own child directory; only one is active at a time,
/// copies are protected and excluded from device backup, and the first export after a process
/// restart sweeps whatever an interrupted export left behind.
final class ProtectedExportFolder {
    private let folder: LocalDataFolders.Folder
    private let failures: ProtectedExportFolderFailures
    private let lock = NSLock()
    private var prepared = false
    private var activeDirectory: URL?

    init(folder: LocalDataFolders.Folder, failures: ProtectedExportFolderFailures) {
        self.folder = folder
        self.failures = failures
    }

    var root: URL {
        folder.location(under: LocalDataFolders.temporaryRoot())
    }

    /// Claims the single export slot and creates its directory.
    func begin() throws -> URL {
        lock.lock()
        defer { lock.unlock() }
        guard activeDirectory == nil else { throw failures.busy }
        if !prepared {
            if FileManager.default.fileExists(atPath: root.path) {
                try FileManager.default.removeItem(at: root)
            }
            prepared = true
        }
        let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        activeDirectory = directory
        return directory
    }

    func protect(_ url: URL) throws {
        do {
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.complete],
                ofItemAtPath: url.path,
            )
        } catch {
            #if !targetEnvironment(simulator)
                throw error
            #endif
        }
        var mutableURL = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try mutableURL.setResourceValues(values)
        try verifyBackupExclusion(url)
    }

    func verifyBackupExclusion(_ url: URL) throws {
        let values = try url.resourceValues(forKeys: [.isExcludedFromBackupKey])
        guard values.isExcludedFromBackup == true else { throw failures.backupExclusionNotApplied }
    }

    /// Removes the temporary copy before releasing its slot, so failed cleanup stays retryable.
    func finish(_ directory: URL) throws {
        do {
            try FileManager.default.removeItem(at: directory)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            // A missing export directory already satisfies the cleanup postcondition.
        } catch {
            throw failures.cleanupFailed
        }
        lock.lock()
        if activeDirectory == directory {
            activeDirectory = nil
        }
        lock.unlock()
    }

    /// Frees the slot after `finish` failed, for features that must not stay blocked. The next
    /// `begin` sweeps the whole folder again, which also removes the abandoned directory.
    func abandon(_ directory: URL) {
        lock.lock()
        if activeDirectory == directory {
            activeDirectory = nil
            prepared = false
        }
        lock.unlock()
    }

    /// Runs `body` while no export is active, for fixtures that model a previous process.
    func withIdleSlot<T>(_ body: () throws -> T) throws -> T {
        lock.lock()
        defer { lock.unlock() }
        guard activeDirectory == nil else { throw failures.busy }
        return try body()
    }

    /// Makes the next `begin` sweep the folder again, as after a process restart.
    func markUnprepared() {
        lock.lock()
        prepared = false
        lock.unlock()
    }

    /// Regular files left under the folder, for cleanup checks.
    func residueCount() -> Int {
        guard let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey]) else {
            return 0
        }
        return files.allObjects.compactMap { $0 as? URL }.filter {
            (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
        }.count
    }
}
