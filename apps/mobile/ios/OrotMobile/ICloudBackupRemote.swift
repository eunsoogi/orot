import CloudKit
import Foundation

/// An encrypted blob staged on the device and split into upload parts.
struct ICloudBackupStagedBlob {
    let blob: ICloudBackupBlob
    let parts: [URL]
}

/// What the backup engine needs from the server. The CloudKit implementation
/// is created only from an account clearance, so every run checks the account
/// before its first record operation.
protocol ICloudBackupRemote {
    /// One-way digest of the account the clearance was issued for.
    var accountID: String { get }
    /// The account's key checks, newest first.
    func keyVerifiers() async throws -> [BackupKeyVerifier]
    /// The requested blobs that exist on the server, by blob ID.
    func existingBlobs(_ blobIDs: [String]) async throws -> [String: ICloudBackupBlob]
    /// Saves the parts and blob records of every staged blob, all or none.
    func upload(_ blobs: [ICloudBackupStagedBlob]) async throws
    /// Saves the snapshot record, and the key check when given, all or none.
    func commit(_ snapshot: ICloudBackupSnapshot, manifest: URL, keyCheck: BackupKeyVerifier?) async throws
    func snapshots() async throws -> [ICloudBackupSnapshot]
    func blobs() async throws -> [(blob: ICloudBackupBlob, created: Date)]
    /// Copies the encrypted manifest of a snapshot to `destination`.
    func downloadManifest(_ snapshotID: String, to destination: URL) async throws
    /// Joins the parts of a blob into `destination`.
    func downloadBlob(_ blob: ICloudBackupBlob, to destination: URL) async throws
    func delete(snapshotIDs: [String], blobs: [ICloudBackupBlob]) async throws
}

/// CloudKit-backed remote for one run.
struct ICloudBackupCloudRemote: ICloudBackupRemote {
    /// CloudKit accepts at most 400 records per modify or fetch operation.
    static let recordsPerOperation = 400

    let store: ICloudBackupStore
    let clearance: ICloudBackupAccountClearance
    let policy: ICloudBackupTransferPolicy

    var accountID: String {
        clearance.accountID
    }

    func keyVerifiers() async throws -> [BackupKeyVerifier] {
        try await store.list(recordType: ICloudBackupRecords.RecordType.keyCheck, desiredKeys: ["keyID", "verifier"], policy: policy, clearance: clearance)
            .sorted { ($0.creationDate ?? .distantPast) > ($1.creationDate ?? .distantPast) }
            .compactMap(ICloudBackupRecords.verifier(from:))
    }

    func existingBlobs(_ blobIDs: [String]) async throws -> [String: ICloudBackupBlob] {
        var found: [String: ICloudBackupBlob] = [:]
        for start in stride(from: 0, to: blobIDs.count, by: Self.recordsPerOperation) {
            let ids = blobIDs[start ..< min(start + Self.recordsPerOperation, blobIDs.count)].map(ICloudBackupRecords.blobRecordID)
            let records = try await store.fetch(ids, desiredKeys: blobKeys, policy: policy, clearance: clearance)
            for record in records.values {
                if let blob = ICloudBackupRecords.blob(from: record) {
                    found[blob.blobID] = blob
                }
            }
        }
        return found
    }

    func upload(_ blobs: [ICloudBackupStagedBlob]) async throws {
        let records = blobs.flatMap { staged in
            staged.parts.enumerated().map { ICloudBackupRecords.partRecord(blobID: staged.blob.blobID, index: $0.offset, file: $0.element) }
                + [ICloudBackupRecords.blobRecord(staged.blob)]
        }
        try await store.save(records, atomically: true, policy: policy, clearance: clearance)
    }

    func commit(_ snapshot: ICloudBackupSnapshot, manifest: URL, keyCheck: BackupKeyVerifier?) async throws {
        let records = [ICloudBackupRecords.snapshotRecord(snapshot, manifest: manifest)] + (keyCheck.map { [ICloudBackupRecords.keyCheckRecord($0)] } ?? [])
        try await store.save(records, atomically: true, policy: policy, clearance: clearance)
    }

    func snapshots() async throws -> [ICloudBackupSnapshot] {
        let keys = ["createdAt", "schemaVersion", "keyID", "deviceInstallID", "totalCipherSize", "deviceLabel"]
        return try await store.list(recordType: ICloudBackupRecords.RecordType.snapshot, desiredKeys: keys, policy: policy, clearance: clearance)
            .compactMap(ICloudBackupRecords.snapshot(from:))
    }

    func blobs() async throws -> [(blob: ICloudBackupBlob, created: Date)] {
        try await store.list(recordType: ICloudBackupRecords.RecordType.blob, desiredKeys: blobKeys, policy: policy, clearance: clearance)
            .compactMap { record in ICloudBackupRecords.blob(from: record).map { ($0, record.creationDate ?? .distantFuture) } }
    }

    func downloadManifest(_ snapshotID: String, to destination: URL) async throws {
        let id = ICloudBackupRecords.snapshotRecordID(snapshotID)
        try await copyAsset(store.fetch([id], desiredKeys: ["manifest"], policy: policy, clearance: clearance)[id]?["manifest"], to: destination)
    }

    func downloadBlob(_ blob: ICloudBackupBlob, to destination: URL) async throws {
        guard FileManager.default.createFile(atPath: destination.path, contents: nil) else { throw ICloudBackupFailure.failed }
        let output = try FileHandle(forWritingTo: destination)
        defer { try? output.close() }
        // Parts are fetched one at a time so a long recording never needs more
        // than one part of extra space.
        for index in 0 ..< blob.partCount {
            let id = ICloudBackupRecords.partRecordID(blobID: blob.blobID, index: index)
            let record = try await store.fetch([id], desiredKeys: ["asset"], policy: policy, clearance: clearance)[id]
            guard let url = (record?["asset"] as? CKAsset)?.fileURL else { throw ICloudBackupFailure.failed }
            try output.write(contentsOf: Data(contentsOf: url, options: .mappedIfSafe))
        }
    }

    func delete(snapshotIDs: [String], blobs: [ICloudBackupBlob]) async throws {
        let ids = snapshotIDs.map(ICloudBackupRecords.snapshotRecordID)
            + blobs.flatMap { blob in
                [ICloudBackupRecords.blobRecordID(blob.blobID)]
                    + (0 ..< blob.partCount).map { ICloudBackupRecords.partRecordID(blobID: blob.blobID, index: $0) }
            }
        for start in stride(from: 0, to: ids.count, by: Self.recordsPerOperation) {
            try await store.delete(Array(ids[start ..< min(start + Self.recordsPerOperation, ids.count)]), policy: policy, clearance: clearance)
        }
    }

    private var blobKeys: [CKRecord.FieldKey] {
        ["kind", "partCount", "cipherSize", "cipherSHA256", "keyID"]
    }

    private func copyAsset(_ value: CKRecordValue?, to destination: URL) throws {
        guard let url = (value as? CKAsset)?.fileURL else { throw ICloudBackupFailure.failed }
        try FileManager.default.copyItem(at: url, to: destination)
    }
}
