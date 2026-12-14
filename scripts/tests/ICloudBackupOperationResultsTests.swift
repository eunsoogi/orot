import CloudKit
@testable import NativeSwiftRegressions
import XCTest

/// Shipping outcome rules for CloudKit fetch and list operations, fed with the
/// result shapes CloudKit documents. These checks do not contact CloudKit.
final class ICloudBackupOperationResultsTests: XCTestCase {
    private let zone = ICloudBackupRecords.zoneID

    /// Cancel synchronously after callback installation, before the manifest
    /// can be submitted. A fresh task must still submit exactly one request.
    func testCancelBeforeManifestRegistrationSkipsAddAndAllowsRetry() async throws {
        let recordID = ICloudBackupRecords.snapshotRecordID("snapshot")
        func request(cancel: Bool) -> Task<Void, Error> {
            Task {
                let operation = CKFetchRecordsOperation(recordIDs: [recordID])
                operation.desiredKeys = ["manifest"]
                var registrations = 0
                defer { XCTAssertEqual(registrations, cancel ? 0 : 1) }
                let outcome = try await ICloudBackupOperationResults.fetchResult(operation, add: { fetch in
                    registrations += 1
                    fetch.fetchRecordsResultBlock?(.success(()))
                }) { done in
                    operation.fetchRecordsResultBlock = done
                    if cancel {
                        withUnsafeCurrentTask { $0?.cancel() }
                    }
                }
                try outcome.get()
            }
        }
        do {
            try await request(cancel: true).value
            XCTFail("Expected cancellation before submission")
        } catch is CancellationError {}
        try await request(cancel: false).value
    }

    private func id(_ name: String) -> CKRecord.ID {
        CKRecord.ID(recordName: name, zoneID: zone)
    }

    private func record(_ name: String, type: String = ICloudBackupRecords.RecordType.snapshot) -> CKRecord {
        CKRecord(recordType: type, recordID: id(name))
    }

    private func partial(_ items: [String: CKError.Code]) -> CKError {
        CKError(.partialFailure, userInfo: [
            CKPartialErrorsByItemIDKey: Dictionary(uniqueKeysWithValues: items.map { (id($0.key), CKError($0.value)) }),
        ])
    }

    private func assertThrows(_ expected: ICloudBackupFailure, _ body: () throws -> some Any, line: UInt = #line) {
        XCTAssertThrowsError(try body(), line: line) {
            XCTAssertEqual(($0 as? ICloudBackupStoreError)?.failure, expected, line: line)
        }
    }

    func testFetchLeavesOutMissingRecordsWhenCloudKitFailsTheOperationForThem() throws {
        var results = ICloudBackupOperationResults(skipsMissingRecords: true)
        results.record(id("a"), .success(record("a")))
        results.record(id("b"), .failure(CKError(.unknownItem)))
        results.record(id("c"), .failure(CKError(.unknownItem)))
        let found = try results.finish(.failure(partial(["b": .unknownItem, "c": .unknownItem])))
        XCTAssertEqual(Set(found.keys), [id("a")])
        XCTAssertTrue(try ICloudBackupOperationResults(skipsMissingRecords: true).finish(.success(())).isEmpty)
    }

    func testFetchStillFailsWhenAnyItemFailedForAnotherReason() {
        var results = ICloudBackupOperationResults(skipsMissingRecords: true)
        results.record(id("b"), .failure(CKError(.unknownItem)))
        results.record(id("c"), .failure(CKError(.quotaExceeded)))
        assertThrows(.quotaExceeded) { try results.finish(.failure(partial(["b": .unknownItem, "c": .quotaExceeded]))) }
        var itemOnly = ICloudBackupOperationResults(skipsMissingRecords: true)
        itemOnly.record(id("c"), .failure(CKError(.networkFailure)))
        assertThrows(.network) { try itemOnly.finish(.success(())) }
        assertThrows(.network) {
            try ICloudBackupOperationResults(skipsMissingRecords: true).finish(.failure(CKError(.networkUnavailable)))
        }
        assertThrows(.failed) {
            try ICloudBackupOperationResults(skipsMissingRecords: true).finish(.failure(CKError(.partialFailure)))
        }
    }

    func testListFailsOnZoneErrorsInsteadOfReturningAnEmptyList() {
        for (code, expected) in [
            (CKError.Code.zoneNotFound, ICloudBackupFailure.zoneMissing),
            (.userDeletedZone, .zoneMissing),
            (.changeTokenExpired, .failed),
        ] {
            var results = ICloudBackupOperationResults(skipsMissingRecords: false)
            results.zone(Result<Void, Error>.failure(CKError(code)))
            assertThrows(expected) { try results.finish(.success(())) }
            assertThrows(expected) { try results.finish(.failure(CKError(.partialFailure, userInfo: [
                CKPartialErrorsByItemIDKey: [self.zone: CKError(code)],
            ]))) }
        }
    }

    func testListFailsWhenOneRecordCouldNotBeRead() {
        var results = ICloudBackupOperationResults(skipsMissingRecords: false)
        results.record(id("a"), .success(record("a")))
        results.record(id("b"), .failure(CKError(.unknownItem)))
        results.zone(Result<Int, Error>.success(1))
        assertThrows(.failed) { try results.finish(.success(())) }
    }

    func testListAppliesDeletionsInOrder() throws {
        var results = ICloudBackupOperationResults(skipsMissingRecords: false)
        results.record(id("a"), .success(record("a")))
        results.record(id("b"), .success(record("b")))
        results.deleted(id("a"))
        results.zone(Result<Int, Error>.success(1))
        XCTAssertEqual(try Set(results.finish(.success(())).keys), [id("b")])
    }

    func testMissingOnlyMeansEveryItemIsUnknown() {
        XCTAssertTrue(ICloudBackupOperationResults.isMissing(CKError(.unknownItem)))
        XCTAssertTrue(ICloudBackupOperationResults.isMissing(partial(["a": .unknownItem])))
        XCTAssertFalse(ICloudBackupOperationResults.isMissing(partial(["a": .unknownItem, "b": .batchRequestFailed])))
        XCTAssertFalse(ICloudBackupOperationResults.isMissing(CKError(.partialFailure)))
        XCTAssertFalse(ICloudBackupOperationResults.isMissing(CocoaError(.fileNoSuchFile)))
    }
}
