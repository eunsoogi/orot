import CloudKit
import Foundation

/// Stable, content-free codes for iCloud backup availability and failures.
///
/// The codes are shown to JavaScript, persisted in backup status and used to
/// choose user notices. They never carry record names, file names, keys or
/// health data, so they are safe in diagnostics.
enum ICloudBackupFailure: String, Error, Equatable {
    /// The build was signed without the iCloud backup entitlement.
    case unavailableInBuild
    case icloudSignedOut
    case icloudRestricted
    case icloudTemporarilyUnavailable
    case couldNotDetermine
    case quotaExceeded
    case network
    /// The server asked to retry later; see `retryAfter`.
    case retryLater
    /// The backup zone is gone, for example after the user deleted Orot data in
    /// iCloud settings. A restore lookup returns no backups. Only a backup
    /// write can recreate the zone.
    case zoneMissing
    /// The request was too large; the caller splits it and retries.
    case limitExceeded
    /// The account's backup key is not on this device yet, or could not be stored.
    case keyUnavailable
    /// There is not enough free space to stage the next encrypted file.
    case deviceStorage
    /// The signed-in Apple Account differs from the one this device backed up to.
    case accountChanged
    case failed

    /// Maps an account status to a failure, or nil when the account is usable.
    static func classify(_ status: CKAccountStatus) -> ICloudBackupFailure? {
        switch status {
        case .available: nil
        case .noAccount: .icloudSignedOut
        case .restricted: .icloudRestricted
        case .temporarilyUnavailable: .icloudTemporarilyUnavailable
        case .couldNotDetermine: .couldNotDetermine
        @unknown default: .couldNotDetermine
        }
    }

    /// Classifies a CloudKit error. A partial failure is reduced to its most
    /// actionable item error, so one quota error is not hidden behind other
    /// records that were merely not attempted. Ties are broken by the code
    /// order below, not by dictionary order, and the longest retry delay of any
    /// item is kept so a retry never comes earlier than the server asked.
    static func classify(_ error: Error) -> (failure: ICloudBackupFailure, retryAfter: TimeInterval?) {
        guard let error = error as? CKError else { return (.failed, nil) }
        guard error.code == .partialFailure,
              let items = error.partialErrorsByItemID?.values.map({ classify($0) }),
              let worst = items.map(\.failure).min(by: { $0.rank < $1.rank })
        else { return (failure(for: error.code), error.retryAfterSeconds) }
        let delays = items.compactMap(\.retryAfter) + [error.retryAfterSeconds].compactMap(\.self)
        return (worst, delays.max())
    }

    private static func failure(for code: CKError.Code) -> ICloudBackupFailure {
        switch code {
        case .notAuthenticated: .icloudSignedOut
        case .managedAccountRestricted, .permissionFailure: .icloudRestricted
        case .accountTemporarilyUnavailable: .icloudTemporarilyUnavailable
        case .quotaExceeded: .quotaExceeded
        case .networkUnavailable, .networkFailure: .network
        case .serviceUnavailable, .requestRateLimited, .zoneBusy: .retryLater
        case .zoneNotFound, .userDeletedZone: .zoneMissing
        case .limitExceeded: .limitExceeded
        default: .failed
        }
    }

    /// Lower values need the user's attention first. Every code has its own
    /// rank, so the choice among item errors is deterministic.
    private var rank: Int {
        switch self {
        case .icloudSignedOut: 0
        case .icloudRestricted: 1
        case .quotaExceeded: 2
        case .zoneMissing: 3
        case .limitExceeded: 4
        case .icloudTemporarilyUnavailable: 5
        case .network: 6
        case .retryLater: 7
        case .keyUnavailable: 8
        case .deviceStorage: 9
        case .accountChanged: 10
        case .failed: 11
        case .couldNotDetermine: 12
        case .unavailableInBuild: 13
        }
    }
}
