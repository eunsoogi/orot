import Foundation

enum RecordingDeletionPaths {
    static let pendingPrefix = ".pending-delete-"
    static func directory(
        allowUnverifiedProtectionForSimulator: Bool,
    ) throws -> URL {
        // Keep recoverable audio backup-eligible on the same volume, outside the permanent UUID-only scan.
        guard let url = LocalDataFolders.Folder.recordingDeletionStaging.location() else {
            throw RecordingFileSecurityError.directoryUnavailable
        }
        try FileManager.default.createDirectory(
            at: url,
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.complete],
        )
        _ = try RecordingFileSecurity.protect(
            url,
            allowUnverifiedProtectionForSimulator: allowUnverifiedProtectionForSimulator,
        )
        return url
    }

    static func pendingURL(
        recordingID: String,
        fileExtension: String,
        allowUnverifiedProtectionForSimulator: Bool,
    ) throws -> URL {
        try directory(
            allowUnverifiedProtectionForSimulator: allowUnverifiedProtectionForSimulator,
        ).appendingPathComponent("\(pendingPrefix)\(recordingID).\(fileExtension)")
    }
}
