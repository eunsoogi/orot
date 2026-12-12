import CloudKit
import Foundation

/// Collects the per-record and per-zone results of one CloudKit operation and
/// decides its outcome. It is separate from `ICloudBackupStore` so the decision
/// can be tested with synthetic CloudKit errors and no iCloud account.
///
/// Fetching by record ID treats records that do not exist as "not uploaded
/// yet": CloudKit reports them as `unknownItem` per record and then fails the
/// whole operation with a partial failure made only of those items. Listing a
/// zone has no such case, so every record or zone error fails the listing
/// rather than returning an incomplete list.
struct ICloudBackupOperationResults {
    let skipsMissingRecords: Bool
    private(set) var records: [CKRecord.ID: CKRecord] = [:]
    private var itemFailure: Error?

    init(skipsMissingRecords: Bool) {
        self.skipsMissingRecords = skipsMissingRecords
    }

    mutating func record(_ recordID: CKRecord.ID, _ result: Result<CKRecord, Error>) {
        switch result {
        case let .success(record):
            records[recordID] = record
        case let .failure(error) where skipsMissingRecords && Self.isMissing(error):
            records[recordID] = nil
        case let .failure(error):
            itemFailure = itemFailure ?? error
        }
    }

    mutating func deleted(_ recordID: CKRecord.ID) {
        records[recordID] = nil
    }

    /// A zone that could not be read, for example because the user deleted
    /// Orot data in iCloud settings (`zoneNotFound`, `userDeletedZone`).
    mutating func zone(_ result: Result<some Any, Error>) {
        if case let .failure(error) = result {
            itemFailure = itemFailure ?? error
        }
    }

    /// Returns the collected records or throws the classified failure. The
    /// operation's own error wins because its partial failure lists every item.
    func finish(_ result: Result<Void, Error>) throws -> [CKRecord.ID: CKRecord] {
        if case let .failure(error) = result, !(skipsMissingRecords && Self.isMissing(error)) {
            throw ICloudBackupStoreError(error)
        }
        if let itemFailure {
            throw ICloudBackupStoreError(itemFailure)
        }
        return records
    }

    /// A missing record, or a partial failure made only of missing records.
    static func isMissing(_ error: Error) -> Bool {
        guard let error = error as? CKError else { return false }
        if error.code == .unknownItem {
            return true
        }
        guard error.code == .partialFailure, let items = error.partialErrorsByItemID, !items.isEmpty else { return false }
        return items.values.allSatisfy { ($0 as? CKError)?.code == .unknownItem }
    }

    /// The cancellation handler takes the operation under the same lock as
    /// submission, then calls CloudKit outside the lock to avoid reentrancy.
    private final class FetchGate: @unchecked Sendable {
        let lock = NSLock()
        var submitted: CKFetchRecordsOperation?
    }

    /// Serialize admission with cancellation so cancel cannot return between
    /// the last check and add. Only an admitted fetch owns a CloudKit callback.
    static func fetchResult(
        _ operation: CKFetchRecordsOperation,
        add: (CKFetchRecordsOperation) -> Void,
        install: (@escaping (Result<Void, Error>) -> Void) -> Void,
    ) async throws -> Result<Void, Error> {
        let gate = FetchGate()
        let result: Result<Void, Error> = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                install { continuation.resume(returning: $0) }
                gate.lock.withLock {
                    guard !Task.isCancelled else {
                        continuation.resume(returning: .failure(CancellationError()))
                        return
                    }
                    gate.submitted = operation
                    add(operation)
                }
            }
        } onCancel: {
            gate.lock.withLock { gate.submitted }?.cancel()
        }
        try Task.checkCancellation()
        return result
    }
}
