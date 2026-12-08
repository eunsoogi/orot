import CloudKit
@testable import NativeSwiftRegressions
import XCTest

/// Shipping CloudKit record mapping, failure classification and build switch,
/// exercised without an iCloud account. These checks do not contact CloudKit.
final class ICloudBackupRecordsTests: XCTestCase {
    private let keyID = Data(repeating: 2, count: 16)

    func testBlobRecordRoundTripsAndRejectsMalformedFields() {
        let blob = ICloudBackupBlob(
            blobID: "recordings-abc", kind: .file, partCount: 3, cipherSize: 70, cipherSHA256: Data(count: 32), keyID: keyID,
        )
        let record = ICloudBackupRecords.blobRecord(blob)
        XCTAssertEqual(record.recordID.zoneID, ICloudBackupRecords.zoneID)
        XCTAssertEqual(record.recordID.recordName, "blob-recordings-abc")
        XCTAssertEqual(ICloudBackupRecords.blob(from: record), blob)
        record["cipherSHA256"] = Data(count: 31) as NSData
        XCTAssertNil(ICloudBackupRecords.blob(from: record))
        let parts = ICloudBackupRecords.blobRecord(blob)
        parts["partCount"] = 0 as NSNumber
        XCTAssertNil(ICloudBackupRecords.blob(from: parts))
        let unnamed = ICloudBackupRecords.blobRecord(ICloudBackupBlob(
            blobID: "", kind: .file, partCount: 1, cipherSize: 1, cipherSHA256: Data(count: 32), keyID: keyID,
        ))
        XCTAssertEqual(unnamed.recordID.recordName, "blob-")
        XCTAssertNil(ICloudBackupRecords.blob(from: unnamed), "an empty blob ID is not a blob")
    }

    func testSnapshotRecordKeepsTheDeviceLabelInEncryptedValues() throws {
        let manifest = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data([1]).write(to: manifest)
        defer { try? FileManager.default.removeItem(at: manifest) }
        let snapshot = ICloudBackupSnapshot(
            snapshotID: "snap-1", createdAt: Date(timeIntervalSince1970: 1_800_000_000), schemaVersion: 22,
            keyID: keyID, deviceInstallID: "install-1", deviceLabel: "iPhone", totalCipherSize: 10,
        )
        let record = ICloudBackupRecords.snapshotRecord(snapshot, manifest: manifest)
        XCTAssertNil(record["deviceLabel"], "the label must not be a plain field")
        XCTAssertNotNil(record["manifest"] as? CKAsset)
        XCTAssertEqual(ICloudBackupRecords.snapshot(from: record), snapshot)
        let invalidFields: [(String, CKRecordValue)] = [
            ("schemaVersion", -1 as NSNumber), ("totalCipherSize", -1 as NSNumber), ("deviceInstallID", "" as NSString),
        ]
        for (field, value) in invalidFields {
            let invalid = ICloudBackupRecords.snapshotRecord(snapshot, manifest: manifest)
            invalid[field] = value
            XCTAssertNil(ICloudBackupRecords.snapshot(from: invalid), field)
        }
    }

    func testKeyCheckRecordRoundTrips() throws {
        let material = try XCTUnwrap(BackupKeyMaterial(raw: Data(repeating: 4, count: 32)))
        let verifier = try BackupKeyVerifier.make(for: material)
        let record = ICloudBackupRecords.keyCheckRecord(verifier)
        XCTAssertEqual(record.recordID.recordName, "key-\(material.keyIDHex)")
        XCTAssertEqual(ICloudBackupRecords.verifier(from: record), verifier)
        let other = try XCTUnwrap(BackupKeyMaterial(raw: Data(repeating: 5, count: 32)))
        record["keyID"] = other.keyID as NSData
        XCTAssertNil(ICloudBackupRecords.verifier(from: record), "a key check filed under another key is rejected")
    }

    func testAccountStatusesMapToContentFreeCodes() {
        XCTAssertNil(ICloudBackupFailure.classify(CKAccountStatus.available))
        XCTAssertEqual(ICloudBackupFailure.classify(CKAccountStatus.noAccount), .icloudSignedOut)
        XCTAssertEqual(ICloudBackupFailure.classify(CKAccountStatus.restricted), .icloudRestricted)
        XCTAssertEqual(ICloudBackupFailure.classify(CKAccountStatus.temporarilyUnavailable), .icloudTemporarilyUnavailable)
        XCTAssertEqual(ICloudBackupFailure.classify(CKAccountStatus.couldNotDetermine), .couldNotDetermine)
    }

    func testCloudKitErrorsMapToUserNoticesAndKeepRetryDelays() {
        let cases: [(CKError.Code, ICloudBackupFailure)] = [
            (.quotaExceeded, .quotaExceeded), (.notAuthenticated, .icloudSignedOut), (.networkUnavailable, .network),
            (.networkFailure, .network), (.zoneNotFound, .zoneMissing), (.userDeletedZone, .zoneMissing),
            (.limitExceeded, .limitExceeded), (.serviceUnavailable, .retryLater), (.internalError, .failed),
        ]
        for (code, expected) in cases {
            XCTAssertEqual(ICloudBackupFailure.classify(CKError(code)).failure, expected, "\(code)")
        }
        let limited = CKError(.requestRateLimited, userInfo: [CKErrorRetryAfterKey: 3.0])
        XCTAssertEqual(ICloudBackupFailure.classify(limited).failure, .retryLater)
        XCTAssertEqual(ICloudBackupFailure.classify(limited).retryAfter, 3)
        XCTAssertEqual(ICloudBackupFailure.classify(CocoaError(.fileNoSuchFile)).failure, .failed)
    }

    func testPartialFailureReportsTheMostActionableItem() {
        let zone = ICloudBackupRecords.zoneID
        let partial = CKError(.partialFailure, userInfo: [CKPartialErrorsByItemIDKey: [
            CKRecord.ID(recordName: "a", zoneID: zone): CKError(.batchRequestFailed),
            CKRecord.ID(recordName: "b", zoneID: zone): CKError(.quotaExceeded),
            CKRecord.ID(recordName: "c", zoneID: zone): CKError(.networkFailure),
        ]])
        XCTAssertEqual(ICloudBackupFailure.classify(partial).failure, .quotaExceeded)
    }

    func testPartialFailureChoiceIsStableAndKeepsTheLongestRetryDelay() {
        let zone = ICloudBackupRecords.zoneID
        var items: [CKRecord.ID: Error] = [:]
        for index in 0 ..< 12 {
            let code: CKError.Code = index.isMultiple(of: 2) ? .networkFailure : .serviceUnavailable
            items[CKRecord.ID(recordName: "r\(index)", zoneID: zone)] = CKError(code, userInfo: [CKErrorRetryAfterKey: Double(index)])
        }
        let partial = CKError(.partialFailure, userInfo: [CKPartialErrorsByItemIDKey: items])
        for _ in 0 ..< 20 {
            let result = ICloudBackupFailure.classify(partial)
            XCTAssertEqual(result.failure, .network)
            XCTAssertEqual(result.retryAfter, 11)
        }
        let quotaAndWait = CKError(.partialFailure, userInfo: [CKPartialErrorsByItemIDKey: [
            CKRecord.ID(recordName: "q", zoneID: zone): CKError(.quotaExceeded),
            CKRecord.ID(recordName: "w", zoneID: zone): CKError(.requestRateLimited, userInfo: [CKErrorRetryAfterKey: 30.0]),
        ]])
        XCTAssertEqual(ICloudBackupFailure.classify(quotaAndWait).failure, .quotaExceeded)
        XCTAssertEqual(ICloudBackupFailure.classify(quotaAndWait).retryAfter, 30)
    }

    func testOnlyTheICloudBackupEntitlementsFileEnablesTheStore() {
        let key = ICloudBackupAvailability.entitlementsInfoKey
        XCTAssertTrue(ICloudBackupAvailability.isEnabledInBuild(infoDictionary: [key: "OrotMobile/OrotMobile.iCloudBackup.entitlements"]))
        for value in ["OrotMobile/OrotMobile.entitlements", "OrotMobile/OrotMobile.routing-diagnostic.entitlements", "", "$(OROT_DEVICE_ENTITLEMENTS)"] {
            XCTAssertFalse(ICloudBackupAvailability.isEnabledInBuild(infoDictionary: [key: value]), value)
        }
        XCTAssertFalse(ICloudBackupAvailability.isEnabledInBuild(infoDictionary: nil))
        XCTAssertFalse(ICloudBackupAvailability.isEnabledInBuild(infoDictionary: [key: 1]))
    }
}
