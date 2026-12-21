import Foundation

/// Names storage failures so the bridge can preserve retry, integrity, and cleanup outcomes.
enum MedicalDocumentFileStoreFailure: Error {
    case directoryUnavailable
    case invalidIdentifier
    case fileProtectionUnavailable
    case cleanupFailed
    case originalMissing
    case originalUnavailable
    case unsupportedOriginal
    case corruptOriginal
    case incarnationMismatch
    case staleReceipt
}

/// A failed backup exclusion keeps reporting `fileProtectionUnavailable`: for medical
/// documents it is part of the protection promise, so it needs no case, code or message.
extension MedicalDocumentFileStoreFailure: ProtectedFileFailure {
    static var backupEligibilityUnavailable: Self {
        .fileProtectionUnavailable
    }
}
