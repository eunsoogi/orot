import CryptoKit
import Foundation

/// One committed snapshot the person can restore, newest first.
struct ICloudBackupRestoreOffer: Equatable {
    let snapshotID: String
    let createdAt: Date
    let deviceLabel: String
    let schemaVersion: Int
    let totalCipherSize: Int
    let keyID: Data
    /// Whether this device holds the backup key the snapshot was written with.
    let keyAvailable: Bool
}

/// Reads snapshots back for a restore. Nothing here touches the app's own
/// database or file sets; `ICloudBackupRestorePlacement` does that, only after
/// every file was downloaded and checked.
enum ICloudBackupRestoreSource {
    static func offers(remote: ICloudBackupRemote, keys: BackupKeyRing) async throws -> [ICloudBackupRestoreOffer] {
        try await remote.snapshots()
            .sorted { $0.createdAt > $1.createdAt }
            .map { snapshot in
                ICloudBackupRestoreOffer(
                    snapshotID: snapshot.snapshotID,
                    createdAt: snapshot.createdAt,
                    deviceLabel: snapshot.deviceLabel,
                    schemaVersion: snapshot.schemaVersion,
                    totalCipherSize: snapshot.totalCipherSize,
                    keyID: snapshot.keyID,
                    keyAvailable: (try? keys.key(for: snapshot.keyID)) != nil,
                )
            }
    }

    /// Downloads and decrypts one snapshot into `directory`: the database copy,
    /// still encrypted with its snapshot key, at `database`, and the files at
    /// `files/<setID>/<name>`. Fails with `keyUnavailable` before any download
    /// when the backup key has not reached this device, and with
    /// `deviceStorage` when the copies would not fit.
    static func extract(
        snapshotID: String,
        remote: ICloudBackupRemote,
        keys: BackupKeyRing,
        directory: ICloudBackupRestoreDirectory,
        freeSpace: @escaping () -> Int64,
    ) async throws -> ICloudBackupManifest {
        guard let snapshot = try await remote.snapshots().first(where: { $0.snapshotID == snapshotID }) else {
            throw ICloudBackupFailure.failed
        }
        guard try keys.key(for: snapshot.keyID) != nil else { throw ICloudBackupFailure.keyUnavailable }
        let staging = ICloudBackupStaging(directory: directory.downloads, freeSpace: freeSpace)
        defer { staging.clear() }
        let reader = ICloudBackupSnapshotReader(remote: remote, keys: keys, staging: staging)
        let manifest = try await reader.manifest(of: snapshot)
        // The snapshot copy, its re-encrypted copy and the files, plus margin.
        let files: Int64 = manifest.files.reduce(0) { $0 + Int64($1.size) }
        let margin: Int64 = 64 * 1024 * 1024
        let needed = Int64(manifest.database.size) * 2 + files + margin
        guard freeSpace() >= needed else { throw ICloudBackupFailure.deviceStorage }
        try await reader.extractDatabase(manifest, to: directory.snapshot)
        try await reader.extractFiles(manifest, into: directory.files)
        return manifest
    }
}

/// The working folder of one restore. Its contents are already decrypted, so
/// it uses complete protection and is excluded from device backup. A failed or
/// abandoned restore removes the whole folder and nothing else.
struct ICloudBackupRestoreDirectory {
    static let snapshotName = "database-snapshot.db"
    static let restoredName = "database-restored.db"

    let root: URL

    var snapshot: URL {
        root.appendingPathComponent(Self.snapshotName)
    }

    /// Written by JavaScript with the device database key.
    var restored: URL {
        root.appendingPathComponent(Self.restoredName)
    }

    var files: URL {
        root.appendingPathComponent("files", isDirectory: true)
    }

    var downloads: URL {
        root.appendingPathComponent("downloads", isDirectory: true)
    }

    func create() throws {
        try ICloudBackupRestorePlacement.createProtectedDirectory(root)
    }

    func remove() {
        try? FileManager.default.removeItem(at: root)
    }
}

/// How a restore placed the snapshot's files.
struct ICloudBackupRestoreResult: Equatable {
    var placedFiles = 0
    /// Files already on the device with the same contents.
    var unchangedFiles = 0
    /// Device files with the same name and other contents, moved aside.
    var movedAsideFiles = 0
    /// Files of sets this app version does not know, left out.
    var skippedFiles = 0
    /// Whether anything was moved to `PreservedBeforeRestore`.
    var preserved = false
}

enum ICloudBackupRestoreError: Error {
    /// A database file appeared while the restore ran; nothing was replaced.
    case databasePresent
    case restoredDatabaseInvalid
}

/// Places a downloaded snapshot without overwriting anything on the device.
///
/// Files go first and the database last, so the app opens a restored database
/// only when its files are in place. A device file is never overwritten: a
/// file with the same name and other contents, and SQLite sidecars left
/// without their database, are moved to `preserved` first. The database is
/// renamed into place only if no database file exists, in one exclusive
/// rename, so a database that appeared meanwhile is never replaced.
struct ICloudBackupRestorePlacement {
    let sets: [BackupFileSet]
    let database: URL
    /// `PreservedBeforeRestore/<time>`, created only when something is moved.
    let preserved: URL
    private var fileManager: FileManager {
        .default
    }

    static let sidecarSuffixes = ["-wal", "-shm", "-journal"]

    func install(_ directory: ICloudBackupRestoreDirectory) throws -> ICloudBackupRestoreResult {
        let restored = directory.restored
        guard fileManager.fileExists(atPath: restored.path),
              !Self.sidecarSuffixes.contains(where: { fileManager.fileExists(atPath: restored.path + $0) })
        else { throw ICloudBackupRestoreError.restoredDatabaseInvalid }
        guard !fileManager.fileExists(atPath: database.path) else { throw ICloudBackupRestoreError.databasePresent }
        var result = ICloudBackupRestoreResult()
        try placeFiles(from: directory.files, into: &result)
        for suffix in Self.sidecarSuffixes {
            let sidecar = URL(fileURLWithPath: database.path + suffix)
            if fileManager.fileExists(atPath: sidecar.path) {
                try moveAside(sidecar, folder: "database", into: &result)
            }
        }
        guard renamex_np(restored.path, database.path, UInt32(RENAME_EXCL)) == 0 else {
            throw errno == EEXIST ? ICloudBackupRestoreError.databasePresent : ICloudBackupFailure.failed
        }
        Self.protect(database, .complete, excluded: nil)
        return result
    }

    private func placeFiles(from root: URL, into result: inout ICloudBackupRestoreResult) throws {
        guard fileManager.fileExists(atPath: root.path) else { return }
        for folder in try fileManager.contentsOfDirectory(atPath: root.path).sorted() {
            let names = try fileManager.contentsOfDirectory(atPath: root.appendingPathComponent(folder).path).sorted()
            guard let set = sets.first(where: { $0.id == folder }) else {
                result.skippedFiles += names.count
                continue
            }
            try fileManager.createDirectory(at: set.directory, withIntermediateDirectories: true)
            for name in names {
                let source = root.appendingPathComponent(folder).appendingPathComponent(name)
                guard set.accepts(name) else {
                    result.skippedFiles += 1
                    continue
                }
                let target = set.directory.appendingPathComponent(name)
                if fileManager.fileExists(atPath: target.path) {
                    if try Self.sha256(target) == Self.sha256(source) {
                        result.unchangedFiles += 1
                        continue
                    }
                    try moveAside(target, folder: set.id, into: &result)
                    result.movedAsideFiles += 1
                }
                // `moveItem` fails instead of replacing a file that appeared meanwhile.
                try fileManager.moveItem(at: source, to: target)
                Self.protect(target, set.restoreProtection, excluded: set.excludedFromDeviceBackup)
                result.placedFiles += 1
            }
        }
    }

    private func moveAside(_ url: URL, folder: String, into result: inout ICloudBackupRestoreResult) throws {
        let destination = preserved.appendingPathComponent(folder, isDirectory: true)
        try Self.createProtectedDirectory(preserved)
        try fileManager.createDirectory(at: destination, withIntermediateDirectories: true)
        try fileManager.moveItem(at: url, to: destination.appendingPathComponent(url.lastPathComponent))
        result.preserved = true
    }

    /// Creates a folder with complete protection, excluded from device backup.
    static func createProtectedDirectory(_ url: URL) throws {
        guard !FileManager.default.fileExists(atPath: url.path) else { return }
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        protect(url, .complete, excluded: true)
    }

    static func protect(_ url: URL, _ protection: FileProtectionType, excluded: Bool?) {
        #if os(iOS)
            try? FileManager.default.setAttributes([.protectionKey: protection], ofItemAtPath: url.path)
        #endif
        guard let excluded else { return }
        var values = URLResourceValues()
        values.isExcludedFromBackup = excluded
        var target = url
        try? target.setResourceValues(values)
    }

    static func sha256(_ url: URL) throws -> Data {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        return Data(hasher.finalize())
    }
}
