import CloudKit
import Foundation

/// A classified CloudKit failure, with the server's retry delay when it gave one.
struct ICloudBackupStoreError: Error, Equatable {
    let failure: ICloudBackupFailure
    let retryAfter: TimeInterval?

    init(_ error: Error) {
        if let known = error as? ICloudBackupStoreError {
            self = known
        } else {
            (failure, retryAfter) = ICloudBackupFailure.classify(error)
        }
    }
}

/// Network rules for one transfer. Automatic backups use Wi-Fi only; manual
/// backups and restore downloads allow cellular only after the user agreed.
struct ICloudBackupTransferPolicy: Equatable {
    var allowsCellularAccess: Bool
    var userInitiated: Bool

    static let automatic = ICloudBackupTransferPolicy(allowsCellularAccess: false, userInitiated: false)

    func configuration() -> CKOperation.Configuration {
        let configuration = CKOperation.Configuration()
        configuration.allowsCellularAccess = allowsCellularAccess
        configuration.qualityOfService = userInitiated ? .userInitiated : .utility
        return configuration
    }
}

/// CloudKit access for app-owned backups in the user's private database.
///
/// This type only moves already encrypted records; it never sees plaintext
/// files or keys. It is created only for builds signed with the iCloud backup
/// entitlement (see `ICloudBackupAvailability`), because creating a container
/// the app is not entitled to is a programming error in CloudKit.
final class ICloudBackupStore {
    private let container: CKContainer
    private var database: CKDatabase {
        container.privateCloudDatabase
    }

    init(container: CKContainer) {
        self.container = container
    }

    /// Returns nil when the account can be used, or the reason it cannot.
    func accountFailure() async -> ICloudBackupFailure? {
        do {
            return try await ICloudBackupFailure.classify(container.accountStatus())
        } catch {
            return ICloudBackupStoreError(error).failure
        }
    }

    /// Creating an existing zone succeeds, so this also restores a zone that
    /// the user removed from iCloud settings.
    func ensureZone(policy: ICloudBackupTransferPolicy) async throws {
        let operation = CKModifyRecordZonesOperation(
            recordZonesToSave: [CKRecordZone(zoneID: ICloudBackupRecords.zoneID)],
            recordZoneIDsToDelete: nil,
        )
        operation.configuration = policy.configuration()
        try await run(operation) { done in operation.modifyRecordZonesResultBlock = done }
    }

    /// Saves records. With `atomically`, CloudKit applies all or none of them in
    /// the custom zone; snapshot commits rely on this.
    func save(_ records: [CKRecord], atomically: Bool, policy: ICloudBackupTransferPolicy) async throws {
        let operation = CKModifyRecordsOperation(recordsToSave: records, recordIDsToDelete: nil)
        operation.savePolicy = .allKeys
        operation.isAtomic = atomically
        operation.configuration = policy.configuration()
        try await run(operation) { done in operation.modifyRecordsResultBlock = done }
    }

    func delete(_ recordIDs: [CKRecord.ID], policy: ICloudBackupTransferPolicy) async throws {
        let operation = CKModifyRecordsOperation(recordsToSave: nil, recordIDsToDelete: recordIDs)
        operation.configuration = policy.configuration()
        try await run(operation) { done in operation.modifyRecordsResultBlock = done }
    }

    /// Fetches records by ID. Missing records are left out rather than failing
    /// the whole request, so callers can tell "not uploaded yet" from errors.
    func fetch(
        _ recordIDs: [CKRecord.ID],
        desiredKeys: [CKRecord.FieldKey]?,
        policy: ICloudBackupTransferPolicy,
    ) async throws -> [CKRecord.ID: CKRecord] {
        let operation = CKFetchRecordsOperation(recordIDs: recordIDs)
        operation.desiredKeys = desiredKeys
        operation.configuration = policy.configuration()
        var found: [CKRecord.ID: CKRecord] = [:]
        var failure: Error?
        operation.perRecordResultBlock = { recordID, result in
            switch result {
            case let .success(record): found[recordID] = record
            case let .failure(error) where (error as? CKError)?.code == .unknownItem: break
            case let .failure(error): failure = failure ?? error
            }
        }
        try await run(operation) { done in operation.fetchRecordsResultBlock = done }
        if let failure {
            throw ICloudBackupStoreError(failure)
        }
        return found
    }

    /// Lists every record of `recordType` in the backup zone without downloading
    /// assets. Zone changes need no queryable index in the CloudKit schema.
    func list(recordType: String, desiredKeys: [CKRecord.FieldKey], policy: ICloudBackupTransferPolicy) async throws -> [CKRecord] {
        let options = CKFetchRecordZoneChangesOperation.ZoneConfiguration()
        options.desiredKeys = desiredKeys
        let operation = CKFetchRecordZoneChangesOperation(
            recordZoneIDs: [ICloudBackupRecords.zoneID],
            configurationsByRecordZoneID: [ICloudBackupRecords.zoneID: options],
        )
        operation.fetchAllChanges = true
        operation.configuration = policy.configuration()
        var records: [CKRecord.ID: CKRecord] = [:]
        operation.recordWasChangedBlock = { recordID, result in
            if case let .success(record) = result, record.recordType == recordType {
                records[recordID] = record
            }
        }
        operation.recordWithIDWasDeletedBlock = { recordID, _ in records[recordID] = nil }
        try await run(operation) { done in operation.fetchRecordZoneChangesResultBlock = done }
        return Array(records.values)
    }

    /// Runs one operation and converts its final result into a classified error.
    /// CloudKit calls each operation's blocks serially, so the collected values
    /// above are not shared across threads.
    private func run(
        _ operation: CKDatabaseOperation,
        install: (@escaping (Result<Void, Error>) -> Void) -> Void,
    ) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            install { result in
                switch result {
                case .success: continuation.resume()
                case let .failure(error): continuation.resume(throwing: ICloudBackupStoreError(error))
                }
            }
            database.add(operation)
        }
    }
}
