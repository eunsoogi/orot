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
    case signedOut
    case restricted
    case temporarilyUnavailable
    case undetermined
    case quotaExceeded
    case network
    /// The server asked to retry later; see `retryAfter`.
    case retryLater
    /// The backup zone is gone, for example after the user deleted Orot data in
    /// iCloud settings. The caller recreates the zone and reports that earlier
    /// backups were removed.
    case zoneMissing
    /// The request was too large; the caller splits it and retries.
    case limitExceeded
    case failed

    /// Maps an account status to a failure, or nil when the account is usable.
    static func classify(_ status: CKAccountStatus) -> ICloudBackupFailure? {
        switch status {
        case .available: nil
        case .noAccount: .signedOut
        case .restricted: .restricted
        case .temporarilyUnavailable: .temporarilyUnavailable
        case .couldNotDetermine: .undetermined
        @unknown default: .undetermined
        }
    }

    /// Classifies a CloudKit error. A partial failure is reduced to its most
    /// actionable item error, so one quota error is not hidden behind other
    /// records that were merely not attempted.
    static func classify(_ error: Error) -> (failure: ICloudBackupFailure, retryAfter: TimeInterval?) {
        guard let error = error as? CKError else { return (.failed, nil) }
        if error.code == .partialFailure,
           let items = error.partialErrorsByItemID?.values.map({ classify($0) }),
           let worst = items.min(by: { $0.failure.priority < $1.failure.priority })
        {
            return worst
        }
        return (failure(for: error.code), error.retryAfterSeconds)
    }

    private static func failure(for code: CKError.Code) -> ICloudBackupFailure {
        switch code {
        case .notAuthenticated: .signedOut
        case .managedAccountRestricted, .permissionFailure: .restricted
        case .accountTemporarilyUnavailable: .temporarilyUnavailable
        case .quotaExceeded: .quotaExceeded
        case .networkUnavailable, .networkFailure: .network
        case .serviceUnavailable, .requestRateLimited, .zoneBusy: .retryLater
        case .zoneNotFound, .userDeletedZone: .zoneMissing
        case .limitExceeded: .limitExceeded
        default: .failed
        }
    }

    /// Lower values need the user's attention first.
    private var priority: Int {
        switch self {
        case .signedOut, .restricted, .quotaExceeded: 0
        case .zoneMissing, .limitExceeded: 1
        case .temporarilyUnavailable, .network, .retryLater: 2
        case .failed: 3
        case .undetermined, .unavailableInBuild: 4
        }
    }
}
