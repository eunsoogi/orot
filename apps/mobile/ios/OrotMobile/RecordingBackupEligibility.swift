import Foundation

/// Backup eligibility of the recording compartment. It stays separate from the shared
/// `ProtectedFileDirectory` on purpose; see `RecordingFileSecurity` for the reasons.
///
/// Every readback goes through a fresh URL, never through the URL value that set the
/// flag, because a URL value answers from its own resource cache.
///
/// Clearing an exclusion that is already set can be undone for a moment: on a macOS host
/// the system writes each exclusion change a second time on a background queue, so an
/// exclusion set shortly before in the same process can land again after it was cleared
/// (#3863). A cleared file is therefore watched for `settleInterval` and cleared again
/// when the exclusion comes back. Files that were already included never wait.
enum RecordingBackupEligibility {
    /// Longest wait for a late exclusion write. Observed delays on a macOS host stayed
    /// well below 100 ms.
    static let settleInterval: TimeInterval = 0.25
    private static let pollMicroseconds: useconds_t = 5000

    /// Only stable UUID-named files in the permanent recording directory belong in device backup.
    static func prepareDirectoryAndFiles(_ directory: URL) throws {
        var cleared = try clearExclusion(directory) ? [directory] : []
        let recordings = try FileManager.default.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: [.isRegularFileKey],
            options: [],
        )
        for recording in recordings {
            let values = try recording.resourceValues(forKeys: [.isRegularFileKey])
            guard values.isRegularFile == true,
                  ["m4a", "caf"].contains(recording.pathExtension.lowercased()),
                  UUID(uuidString: recording.deletingPathExtension().lastPathComponent) != nil
            else {
                throw RecordingFileSecurityError.backupEligibilityNotApplied
            }
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.complete],
                ofItemAtPath: recording.path,
            )
            if try clearExclusion(recording) {
                cleared.append(recording)
            }
        }
        try settle(cleared)
        for recording in recordings {
            try verify(recording)
        }
        try verify(directory)
    }

    static func markEligible(_ url: URL) throws {
        if try clearExclusion(url) {
            try settle([url])
        }
    }

    /// Reads the flag through a fresh URL; a missing value counts as excluded.
    static func verify(_ url: URL) throws {
        guard try !isExcluded(url) else {
            throw RecordingFileSecurityError.backupEligibilityNotApplied
        }
    }

    /// Clears the flag and reports whether it was set before.
    private static func clearExclusion(_ url: URL) throws -> Bool {
        let wasExcluded = try isExcluded(url)
        var mutableURL = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = false
        try mutableURL.setResourceValues(values)
        return wasExcluded
    }

    private static func settle(_ urls: [URL]) throws {
        guard !urls.isEmpty else { return }
        let deadline = Date().addingTimeInterval(settleInterval)
        repeat {
            usleep(pollMicroseconds)
            for url in urls where try isExcluded(url) {
                _ = try clearExclusion(url)
            }
        } while Date() < deadline
    }

    private static func isExcluded(_ url: URL) throws -> Bool {
        let fresh = URL(fileURLWithPath: url.path)
        return try fresh.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup != false
    }
}
