import CloudKit
import CryptoKit
import Foundation

/// A classified CloudKit failure, with the server's retry delay when it gave one.
struct ICloudBackupStoreError: Error, Equatable {
    let failure: ICloudBackupFailure
    let retryAfter: TimeInterval?

    init(_ error: Error) {
        if let known = error as? ICloudBackupStoreError {
            self = known
        } else if let failure = error as? ICloudBackupFailure {
            self.failure = failure
            retryAfter = nil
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

/// Proof that the iCloud account was checked for this run of backup work.
///
/// Record operations take a clearance, and only `ICloudBackupStore.clearAccount`
/// can make one, so no code path can read or write backup records without
/// checking the account first. `accountID` is a one-way digest of the user
/// record ID, kept to notice a different Apple Account on a later run.
struct ICloudBackupAccountClearance {
    let accountID: String

    fileprivate init(accountID: String) {
        self.accountID = accountID
    }
}

/// Whether a run may create the backup zone. Only a backup write creates it;
/// lookups, account checks and restores only read, so a zone the user removed
/// in iCloud settings stays removed until the next backup is written, and a
/// lookup there finds no backup.
enum ICloudBackupZoneUse: Equatable {
    case read
    case write
}

/// The CloudKit calls behind `clearAccount`, so its zone rule can be checked
/// without CloudKit.
protocol ICloudBackupAccountService {
    func accountStatus() async throws -> CKAccountStatus
    func userRecordName() async throws -> String
    func createZone(policy: ICloudBackupTransferPolicy) async throws
}

extension ICloudBackupAccountService {
    /// Returns nil when the account can be used, or the reason it cannot.
    func accountFailure() async -> ICloudBackupFailure? {
        do {
            return try await ICloudBackupFailure.classify(accountStatus())
        } catch {
            return ICloudBackupStoreError(error).failure
        }
    }

    /// Checks the account and returns the clearance that every record
    /// operation requires; with `.write` it also makes sure the backup zone
    /// exists. Call it at the start of each backup or restore run; a clearance
    /// is not kept across runs.
    func clearAccount(policy: ICloudBackupTransferPolicy, zone: ICloudBackupZoneUse) async throws -> ICloudBackupAccountClearance {
        if let failure = await accountFailure() {
            throw ICloudBackupStoreError(failure)
        }
        let recordName: String
        do {
            recordName = try await userRecordName()
        } catch {
            throw ICloudBackupStoreError(error)
        }
        if zone == .write {
            try await createZone(policy: policy)
        }
        let digest = SHA256.hash(data: Data("orot-backup-account-v1:\(recordName)".utf8))
        return ICloudBackupAccountClearance(accountID: BackupKeyMaterial.hex(Data(digest)))
    }
}

/// CloudKit access for app-owned backups in the user's private database.
///
/// This type only moves already encrypted records; it never sees plaintext
/// files or keys. It is created only for builds signed with the iCloud backup
/// entitlement (see `ICloudBackupAvailability`), because creating a container
/// the app is not entitled to is a programming error in CloudKit.
final class ICloudBackupStore: ICloudBackupAccountService {
    private let container: CKContainer
    private var database: CKDatabase {
        container.privateCloudDatabase
    }

    init(container: CKContainer) {
        self.container = container
    }

    func accountStatus() async throws -> CKAccountStatus {
        try await container.accountStatus()
    }

    func userRecordName() async throws -> String {
        try await container.userRecordID().recordName
    }

    /// Creating an existing zone succeeds, so this also restores a zone that
    /// the user removed from iCloud settings. Only a backup write calls it.
    func createZone(policy: ICloudBackupTransferPolicy) async throws {
        let operation = CKModifyRecordZonesOperation(
            recordZonesToSave: [CKRecordZone(zoneID: ICloudBackupRecords.zoneID)],
            recordZoneIDsToDelete: nil,
        )
        operation.configuration = policy.configuration()
        try await run(operation) { done in operation.modifyRecordZonesResultBlock = done }
    }

    /// Saves records. With `atomically`, CloudKit applies all or none of them in
    /// the custom zone; snapshot commits rely on this.
    func save(
        _ records: [CKRecord],
        atomically: Bool,
        policy: ICloudBackupTransferPolicy,
        clearance _: ICloudBackupAccountClearance,
    ) async throws {
        let operation = CKModifyRecordsOperation(recordsToSave: records, recordIDsToDelete: nil)
        operation.savePolicy = .allKeys
        operation.isAtomic = atomically
        operation.configuration = policy.configuration()
        try await run(operation) { done in operation.modifyRecordsResultBlock = done }
    }

    func delete(
        _ recordIDs: [CKRecord.ID],
        policy: ICloudBackupTransferPolicy,
        clearance _: ICloudBackupAccountClearance,
    ) async throws {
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
        clearance _: ICloudBackupAccountClearance,
    ) async throws -> [CKRecord.ID: CKRecord] {
        let operation = CKFetchRecordsOperation(recordIDs: recordIDs)
        operation.desiredKeys = desiredKeys
        operation.configuration = policy.configuration()
        var results = ICloudBackupOperationResults(skipsMissingRecords: true)
        operation.perRecordResultBlock = { recordID, result in results.record(recordID, result) }
        let outcome = try await ICloudBackupOperationResults.fetchResult(operation, add: { self.database.add($0) }) { done in
            operation.fetchRecordsResultBlock = done
        }
        return try results.finish(outcome)
    }

    /// Lists every record of `recordType` in the backup zone without downloading
    /// assets. Zone changes need no queryable index in the CloudKit schema. Any
    /// unreadable record or zone fails the listing instead of shortening it.
    func list(
        recordType: String,
        desiredKeys: [CKRecord.FieldKey],
        policy: ICloudBackupTransferPolicy,
        clearance _: ICloudBackupAccountClearance,
    ) async throws -> [CKRecord] {
        let options = CKFetchRecordZoneChangesOperation.ZoneConfiguration()
        options.desiredKeys = desiredKeys
        let operation = CKFetchRecordZoneChangesOperation(
            recordZoneIDs: [ICloudBackupRecords.zoneID],
            configurationsByRecordZoneID: [ICloudBackupRecords.zoneID: options],
        )
        operation.fetchAllChanges = true
        operation.configuration = policy.configuration()
        var results = ICloudBackupOperationResults(skipsMissingRecords: false)
        operation.recordWasChangedBlock = { recordID, result in results.record(recordID, result) }
        operation.recordWithIDWasDeletedBlock = { recordID, _ in results.deleted(recordID) }
        operation.recordZoneFetchResultBlock = { _, result in results.zone(result) }
        let outcome = await result(of: operation) { done in operation.fetchRecordZoneChangesResultBlock = done }
        return try results.finish(outcome).values.filter { $0.recordType == recordType }
    }

    /// Runs one operation and converts its final result into a classified error.
    private func run(
        _ operation: CKDatabaseOperation,
        install: (@escaping (Result<Void, Error>) -> Void) -> Void,
    ) async throws {
        if case let .failure(error) = await result(of: operation, install: install) {
            throw ICloudBackupStoreError(error)
        }
    }

    /// Runs one operation and returns its final result unclassified. CloudKit
    /// calls each operation's blocks serially, so the values the callers collect
    /// in those blocks are not shared across threads.
    private func result(
        of operation: CKDatabaseOperation,
        install: (@escaping (Result<Void, Error>) -> Void) -> Void,
    ) async -> Result<Void, Error> {
        await withCheckedContinuation { (continuation: CheckedContinuation<Result<Void, Error>, Never>) in
            install { continuation.resume(returning: $0) }
            database.add(operation)
        }
    }
}
