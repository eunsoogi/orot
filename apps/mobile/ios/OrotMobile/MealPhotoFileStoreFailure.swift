import Foundation

/// Closed failure categories for meal photo files. They never carry paths, file
/// names, or image contents, so callers can report them without exposing private data.
enum MealPhotoFileStoreFailure: Error, Equatable {
    case directoryUnavailable
    case invalidIdentifier
    case duplicateIdentifier
    case fileMissing
    case fileProtectionUnavailable
    case backupEligibilityUnavailable
    case cleanupFailed
}

extension MealPhotoFileStoreFailure: ProtectedFileFailure {}
