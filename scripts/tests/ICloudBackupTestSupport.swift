import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// In-memory stand-in for the user's CloudKit private database. It keeps the
/// encrypted bytes it receives, so tests can read snapshots back through the
/// shipping reader.
final class ICloudBackupTestRemote: ICloudBackupRemote {
    var accountID = "account-a"
    var verifiers: [BackupKeyVerifier] = []
    var blobRecords: [String: (blob: ICloudBackupBlob, created: Date)] = [:]
    var parts: [String: [Data]] = [:]
    var snapshotRecords: [String: (snapshot: ICloudBackupSnapshot, manifest: Data)] = [:]
    var uploads: [[String]] = []
    /// Records per save, parts plus blob records.
    var uploadRecordCounts: [Int] = []
    var deletedSnapshots: [String] = []
    var deletedBlobs: [String] = []
    /// Every download, in order: manifests by snapshot ID, blobs by blob ID.
    var downloadedManifests: [String] = []
    var downloadedBlobs: [String] = []
    var failUploads = false
    /// Listing fails as CloudKit does after the user removed the backup zone.
    var zoneMissing = false
    /// Removes blobs right before a commit check, like another device's cleanup.
    var dropBeforeCommit: Set<String> = []
    var now = Date(timeIntervalSince1970: 1_800_000_000)

    func keyVerifiers() async throws -> [BackupKeyVerifier] {
        verifiers
    }

    func existingBlobs(_ blobIDs: [String]) async throws -> [String: ICloudBackupBlob] {
        if !dropBeforeCommit.isEmpty, blobIDs.contains(where: { $0.hasPrefix("db-") }) {
            for id in dropBeforeCommit {
                blobRecords[id] = nil
            }
            dropBeforeCommit = []
        }
        return blobIDs.reduce(into: [:]) { found, id in found[id] = blobRecords[id]?.blob }
    }

    func upload(_ blobs: [ICloudBackupStagedBlob]) async throws {
        if failUploads {
            throw ICloudBackupFailure.network
        }
        uploads.append(blobs.map(\.blob.blobID))
        uploadRecordCounts.append(blobs.reduce(0) { $0 + $1.parts.count + 1 })
        for staged in blobs {
            parts[staged.blob.blobID] = try staged.parts.map { try Data(contentsOf: $0) }
            blobRecords[staged.blob.blobID] = (staged.blob, now)
        }
    }

    func commit(_ snapshot: ICloudBackupSnapshot, manifest: URL, keyCheck: BackupKeyVerifier?) async throws {
        snapshotRecords[snapshot.snapshotID] = try (snapshot, Data(contentsOf: manifest))
        if let keyCheck {
            verifiers.insert(keyCheck, at: 0)
        }
    }

    func snapshots() async throws -> [ICloudBackupSnapshot] {
        if zoneMissing {
            throw ICloudBackupFailure.zoneMissing
        }
        return snapshotRecords.values.map(\.snapshot)
    }

    func blobs() async throws -> [(blob: ICloudBackupBlob, created: Date)] {
        Array(blobRecords.values)
    }

    func downloadManifest(_ snapshotID: String, to destination: URL) async throws {
        downloadedManifests.append(snapshotID)
        guard let manifest = snapshotRecords[snapshotID]?.manifest else { throw ICloudBackupFailure.failed }
        try manifest.write(to: destination)
    }

    func downloadBlob(_ blob: ICloudBackupBlob, to destination: URL) async throws {
        downloadedBlobs.append(blob.blobID)
        guard let stored = parts[blob.blobID] else { throw ICloudBackupFailure.failed }
        try stored.reduce(Data(), +).write(to: destination)
    }

    func delete(snapshotIDs: [String], blobs: [ICloudBackupBlob]) async throws {
        for id in snapshotIDs {
            snapshotRecords[id] = nil
        }
        for blob in blobs {
            blobRecords[blob.blobID] = nil
            parts[blob.blobID] = nil
        }
        deletedSnapshots += snapshotIDs
        deletedBlobs += blobs.map(\.blobID)
    }
}

final class ICloudBackupTestKeychain: BackupKeyStorage {
    var items: [Data] = []

    func synchronizedKeys() throws -> [Data] {
        items
    }

    func addSynchronizedKey(_ raw: Data, account _: String) throws {
        items.append(raw)
    }
}

/// A temporary app container with the registered file set folders.
struct ICloudBackupTestContainer {
    let root: URL
    let support: URL
    let sets: [BackupFileSet]

    init() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        support = root.appendingPathComponent("Support", isDirectory: true)
        sets = ICloudBackupFileSets.registered(applicationSupport: support)
        for set in sets {
            try FileManager.default.createDirectory(at: set.directory, withIntermediateDirectories: true)
        }
    }

    func set(_ id: String) -> BackupFileSet {
        sets.first { $0.id == id }!
    }

    @discardableResult
    func write(_ setID: String, _ name: String, _ bytes: Data) throws -> URL {
        let url = set(setID).directory.appendingPathComponent(name)
        try bytes.write(to: url)
        return url
    }

    func staging(freeSpace: @escaping () -> Int64 = { .max }, partSize: Int = ICloudBackupRecords.partSize) -> ICloudBackupStaging {
        ICloudBackupStaging(directory: root.appendingPathComponent("Staging"), partSize: partSize, freeSpace: freeSpace)
    }

    /// Stands in for the JavaScript export: an opaque file in the staging folder.
    func exportDatabase(_ staging: ICloudBackupStaging, _ bytes: Data, schemaVersion: Int = 22) throws -> ICloudBackupDatabaseSnapshot {
        try staging.reset()
        let url = staging.directory.appendingPathComponent("database-snapshot.db")
        try bytes.write(to: url)
        return ICloudBackupDatabaseSnapshot(url: url, snapshotKey: "snapshot-key", schemaVersion: schemaVersion, fingerprint: UUID().uuidString)
    }

    func remove() {
        try? FileManager.default.removeItem(at: root)
    }
}
