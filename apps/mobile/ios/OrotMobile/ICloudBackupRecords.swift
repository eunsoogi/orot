import CloudKit
import Foundation

/// CloudKit record layout for app-owned backups in the user's private database.
///
/// All records live in one custom zone so a snapshot and its file records can
/// be saved atomically. Record contents are already encrypted on the device;
/// plain fields hold only what the server needs to link records (identifiers,
/// counts, cipher sizes and digests of ciphertext). Readable metadata such as
/// the device label goes into `encryptedValues`.
enum ICloudBackupRecords {
    static let containerIdentifier = "iCloud.com.orot.mobile"
    static let zoneID = CKRecordZone.ID(zoneName: "OrotBackupZone", ownerName: CKCurrentUserDefaultName)

    enum RecordType {
        static let blobPart = "BackupBlobPart"
        static let blob = "BackupBlob"
        static let snapshot = "BackupSnapshot"
        static let keyCheck = "BackupKeyCheck"
    }

    /// Uploads are split into parts so a failed transfer repeats one part, not
    /// a whole recording. Apple does not document an asset size limit.
    static let partSize = 32 * 1024 * 1024

    static func partRecordID(blobID: String, index: Int) -> CKRecord.ID {
        CKRecord.ID(recordName: "blob-\(blobID)-\(index)", zoneID: zoneID)
    }

    static func blobRecordID(_ blobID: String) -> CKRecord.ID {
        CKRecord.ID(recordName: "blob-\(blobID)", zoneID: zoneID)
    }

    static func snapshotRecordID(_ snapshotID: String) -> CKRecord.ID {
        CKRecord.ID(recordName: snapshotID, zoneID: zoneID)
    }

    static func keyCheckRecordID(_ keyID: Data) -> CKRecord.ID {
        CKRecord.ID(recordName: "key-\(BackupKeyMaterial.hex(keyID))", zoneID: zoneID)
    }

    static func partRecord(blobID: String, index: Int, file: URL) -> CKRecord {
        let record = CKRecord(recordType: RecordType.blobPart, recordID: partRecordID(blobID: blobID, index: index))
        record["blobID"] = blobID as NSString
        record["partIndex"] = index as NSNumber
        record["asset"] = CKAsset(fileURL: file)
        return record
    }

    static func blobRecord(_ blob: ICloudBackupBlob) -> CKRecord {
        let record = CKRecord(recordType: RecordType.blob, recordID: blobRecordID(blob.blobID))
        record["kind"] = blob.kind.rawValue as NSString
        record["partCount"] = blob.partCount as NSNumber
        record["cipherSize"] = blob.cipherSize as NSNumber
        record["cipherSHA256"] = blob.cipherSHA256 as NSData
        record["keyID"] = blob.keyID as NSData
        return record
    }

    static func blob(from record: CKRecord) -> ICloudBackupBlob? {
        guard record.recordType == RecordType.blob,
              record.recordID.recordName.count > "blob-".count,
              record.recordID.recordName.hasPrefix("blob-"),
              let kind = (record["kind"] as? String).flatMap(ICloudBackupBlob.Kind.init(rawValue:)),
              let partCount = record["partCount"] as? Int, partCount > 0,
              let cipherSize = record["cipherSize"] as? Int, cipherSize >= 0,
              let digest = record["cipherSHA256"] as? Data, digest.count == 32,
              let keyID = record["keyID"] as? Data, keyID.count == BackupEnvelopeHeader.keyIDLength
        else { return nil }
        return ICloudBackupBlob(
            blobID: String(record.recordID.recordName.dropFirst("blob-".count)),
            kind: kind,
            partCount: partCount,
            cipherSize: cipherSize,
            cipherSHA256: digest,
            keyID: keyID,
        )
    }

    /// The record name is derived from the verifier's own key ID, so a key
    /// check can never be filed under another key.
    static func keyCheckRecord(_ verifier: BackupKeyVerifier) -> CKRecord {
        let record = CKRecord(recordType: RecordType.keyCheck, recordID: keyCheckRecordID(verifier.keyID))
        record["keyID"] = verifier.keyID as NSData
        record["verifier"] = verifier.sealed as NSData
        return record
    }

    static func verifier(from record: CKRecord) -> BackupKeyVerifier? {
        guard record.recordType == RecordType.keyCheck,
              let keyID = record["keyID"] as? Data, keyID.count == BackupEnvelopeHeader.keyIDLength,
              record.recordID == keyCheckRecordID(keyID),
              let sealed = record["verifier"] as? Data
        else { return nil }
        return BackupKeyVerifier(keyID: keyID, sealed: sealed)
    }

    static func snapshotRecord(_ snapshot: ICloudBackupSnapshot, manifest: URL) -> CKRecord {
        let record = CKRecord(
            recordType: RecordType.snapshot,
            recordID: snapshotRecordID(snapshot.snapshotID),
        )
        record["createdAt"] = snapshot.createdAt as NSDate
        record["schemaVersion"] = snapshot.schemaVersion as NSNumber
        record["keyID"] = snapshot.keyID as NSData
        record["deviceInstallID"] = snapshot.deviceInstallID as NSString
        record["totalCipherSize"] = snapshot.totalCipherSize as NSNumber
        record["manifest"] = CKAsset(fileURL: manifest)
        record.encryptedValues["deviceLabel"] = snapshot.deviceLabel as NSString
        return record
    }

    static func snapshot(from record: CKRecord) -> ICloudBackupSnapshot? {
        guard record.recordType == RecordType.snapshot,
              let createdAt = record["createdAt"] as? Date,
              let schemaVersion = record["schemaVersion"] as? Int, schemaVersion >= 0,
              let keyID = record["keyID"] as? Data, keyID.count == BackupEnvelopeHeader.keyIDLength,
              let device = record["deviceInstallID"] as? String, !device.isEmpty,
              let size = record["totalCipherSize"] as? Int, size >= 0
        else { return nil }
        return ICloudBackupSnapshot(
            snapshotID: record.recordID.recordName,
            createdAt: createdAt,
            schemaVersion: schemaVersion,
            keyID: keyID,
            deviceInstallID: device,
            deviceLabel: record.encryptedValues["deviceLabel"] as? String ?? "",
            totalCipherSize: size,
        )
    }
}

/// One encrypted file split into `partCount` part records.
struct ICloudBackupBlob: Equatable {
    enum Kind: String {
        case database = "db"
        case file
        case manifest
    }

    let blobID: String
    let kind: Kind
    let partCount: Int
    let cipherSize: Int
    let cipherSHA256: Data
    let keyID: Data
}

/// Server summary of one committed snapshot. The file list itself is inside the
/// encrypted manifest asset.
struct ICloudBackupSnapshot: Equatable {
    let snapshotID: String
    let createdAt: Date
    let schemaVersion: Int
    let keyID: Data
    let deviceInstallID: String
    let deviceLabel: String
    let totalCipherSize: Int
}
