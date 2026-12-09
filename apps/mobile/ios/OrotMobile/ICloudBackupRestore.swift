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
    /// A missing backup zone means there is no backup; the lookup never
    /// creates it (see `ICloudBackupZoneUse`).
    static func offers(remote: ICloudBackupRemote, keys: BackupKeyRing) async throws -> [ICloudBackupRestoreOffer] {
        let snapshots: [ICloudBackupSnapshot]
        do {
            snapshots = try await remote.snapshots()
        } catch where ICloudBackupStoreError(error).failure == .zoneMissing {
            return []
        }
        return snapshots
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
    /// when the backup key has not reached this device, with `newerSchema`
    /// before the payload when the snapshot's schema is above
    /// `maxSchemaVersion` or its manifest version is unknown, with `damaged`
    /// when what was downloaded is not intact, and with `deviceStorage` when
    /// the copies would not fit.
    static func extract(
        snapshotID: String,
        maxSchemaVersion: Int,
        remote: ICloudBackupRemote,
        keys: BackupKeyRing,
        directory: ICloudBackupRestoreDirectory,
        freeSpace: @escaping () -> Int64,
    ) async throws -> ICloudBackupManifest {
        guard let snapshot = try await remote.snapshots().first(where: { $0.snapshotID == snapshotID }) else {
            throw ICloudBackupFailure.failed
        }
        // A newer schema is refused from the snapshot record, before anything
        // is downloaded, and again from the manifest, before the payload.
        guard snapshot.schemaVersion <= maxSchemaVersion else { throw ICloudBackupRestoreError.newerSchema }
        guard try keys.key(for: snapshot.keyID) != nil else { throw ICloudBackupFailure.keyUnavailable }
        let staging = ICloudBackupStaging(directory: directory.downloads, freeSpace: freeSpace)
        defer { staging.clear() }
        let reader = ICloudBackupSnapshotReader(remote: remote, keys: keys, staging: staging)
        do {
            let manifest = try await reader.manifest(of: snapshot)
            guard manifest.schemaVersion <= maxSchemaVersion else { throw ICloudBackupRestoreError.newerSchema }
            try await extractPayload(manifest, reader: reader, directory: directory, freeSpace: freeSpace)
            return manifest
        } catch {
            throw ICloudBackupRestoreError.reading(error)
        }
    }

    private static func extractPayload(
        _ manifest: ICloudBackupManifest,
        reader: ICloudBackupSnapshotReader,
        directory: ICloudBackupRestoreDirectory,
        freeSpace: () -> Int64,
    ) async throws {
        // The snapshot copy, its re-encrypted copy and the files, plus margin.
        let files: Int64 = manifest.files.reduce(0) { $0 + Int64($1.size) }
        let margin: Int64 = 64 * 1024 * 1024
        let needed = Int64(manifest.database.size) * 2 + files + margin
        guard freeSpace() >= needed else { throw ICloudBackupFailure.deviceStorage }
        try await reader.extractDatabase(manifest, to: directory.snapshot)
        try await reader.extractFiles(manifest, into: directory.files)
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
    /// Placement failed and could not be fully undone: some restored files
    /// stay placed and some device files stay in `PreservedBeforeRestore`.
    /// The database was not placed, so a retry continues the restore.
    case stoppedPartway
    /// The snapshot was written by a newer app: its schema, manifest or
    /// envelope version is one this app cannot read.
    case newerSchema
    /// The snapshot could not be read back intact: an envelope failed
    /// authentication, was cut short, or the manifest or a file did not match.
    case damaged

    /// The bridge code for errors that the screens explain on their own.
    var bridgeCode: String? {
        switch self {
        case .stoppedPartway: "stoppedPartway"
        case .newerSchema: "newerSchema"
        case .damaged: "damaged"
        case .databasePresent, .restoredDatabaseInvalid: nil
        }
    }

    /// Names reading errors by what the person can do about them: update the
    /// app, or use another backup. Other errors, such as network failures,
    /// pass through unchanged.
    static func reading(_ error: Error) -> Error {
        switch error {
        case ICloudBackupManifestError.unsupportedVersion, BackupEnvelopeError.unsupportedVersion:
            ICloudBackupRestoreError.newerSchema
        case ICloudBackupManifestError.invalidContent:
            ICloudBackupRestoreError.damaged
        case let envelope as BackupEnvelopeError:
            switch envelope {
            case .invalidHeader, .authenticationFailed, .truncated, .trailingData: ICloudBackupRestoreError.damaged
            case .keyUnavailable: ICloudBackupFailure.keyUnavailable
            case .unsupportedVersion, .unreadableSource, .unwritableDestination: error
            }
        default:
            error
        }
    }
}
