import Foundation

/// Closed failure categories that the shared protected file types report. Each store keeps
/// its own failure enum; cases with these names witness the requirements, so callers keep
/// seeing the store's own type. No case carries a path, a file name, or file contents.
protocol ProtectedFileFailure: Error {
    static var directoryUnavailable: Self { get }
    static var invalidIdentifier: Self { get }
    static var fileProtectionUnavailable: Self { get }
    static var backupEligibilityUnavailable: Self { get }
    static var cleanupFailed: Self { get }
}

/// One protected compartment in `Application Support/<name>` (or a test root). Every file
/// and the directory itself require `FileProtectionType.complete`, verified by reading the
/// attribute back, and carry the store's device-backup flag, also read back. The flag is a
/// parameter because stores differ on purpose: meal photos stay in device backup, medical
/// documents (and the conversation photos kept through their store) do not. Recordings do
/// not use this type; `RecordingFileSecurity` explains why. Paths and file names are never
/// logged.
struct ProtectedFileDirectory<Failure: ProtectedFileFailure> {
    let fileManager: FileManager
    /// Directory name under Application Support; on-disk names never change.
    let name: String
    /// The store's backup flag for the directory and, unless overridden, for each file.
    let excludedFromBackup: Bool
    /// Fixed log prefix such as `meal-photo-protection`.
    let logLabel: String
    let rootOverride: URL?
    /// Reported when the compartment cannot be created. Medical documents report
    /// `fileProtectionUnavailable` here, which their bridge has always sent.
    var creationFailure: Failure = .directoryUnavailable

    /// Read-only location. It never creates or re-protects the compartment.
    func location() throws -> URL {
        if let rootOverride {
            return rootOverride
        }
        guard let support = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { throw Failure.directoryUnavailable }
        return support.appendingPathComponent(name, isDirectory: true)
    }

    /// Creates the compartment when missing and verifies its protection and backup flag.
    func prepared() throws -> URL {
        let url = try location()
        do {
            try fileManager.createDirectory(
                at: url,
                withIntermediateDirectories: true,
                attributes: [.protectionKey: FileProtectionType.complete],
            )
        } catch {
            throw creationFailure
        }
        try protect(url)
        return url
    }

    /// Applies complete protection and the backup flag, then reads both back. Absent
    /// FileManager metadata (seen on Simulator volumes) may fall back to the URL value;
    /// a present but weaker value always fails closed.
    func protect(_ url: URL, excludedFromBackup override: Bool? = nil) throws {
        let excluded = override ?? excludedFromBackup
        let raw: Any?
        let attributes: [FileAttributeKey: Any]
        do {
            try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
            attributes = try fileManager.attributesOfItem(atPath: url.path)
            raw = attributes[.protectionKey]
            if raw == nil {
                try (url as NSURL).setResourceValue(URLFileProtection.complete.rawValue, forKey: .fileProtectionKey)
            }
        } catch {
            NSLog("%@: verification-failed", logLabel)
            throw Failure.fileProtectionUnavailable
        }
        let observed = try? URL(fileURLWithPath: url.path).resourceValues(forKeys: [.fileProtectionKey])
        let isProtected = raw == nil
            ? observed?.fileProtection == .complete
            : (raw as? FileProtectionType) == .complete
            && (observed?.fileProtection == nil || observed?.fileProtection == .complete)
        guard isProtected else {
            NSLog("%@: protected=0", logLabel)
            #if OROT_TESTS
                diagnose(raw: raw, observed: observed?.fileProtection, kind: attributes[.type] as? FileAttributeType)
            #endif
            throw Failure.fileProtectionUnavailable
        }
        do {
            var mutableURL = url
            var values = URLResourceValues()
            values.isExcludedFromBackup = excluded
            try mutableURL.setResourceValues(values)
            let backup = try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey])
            guard backup.isExcludedFromBackup == excluded else {
                throw Failure.backupEligibilityUnavailable
            }
        } catch {
            NSLog("%@: backup-eligible=0", logLabel)
            throw Failure.backupEligibilityUnavailable
        }
    }

    #if OROT_TESTS
        /// Test builds only: fixed categories tell hosted metadata differences apart. Raw
        /// values and paths are never logged, because both can be private.
        private func diagnose(raw: Any?, observed: URLFileProtection?, kind: FileAttributeType?) {
            let rawState = raw == nil ? "absent" : (raw as? FileProtectionType) == nil ? "unsupported-type"
                : (raw as? FileProtectionType) == .complete ? "complete" : "non-complete"
            let resourceState = observed == nil ? "absent" : observed == .complete ? "complete" : "non-complete"
            let itemState = kind == .typeDirectory ? "directory" : kind == .typeRegular ? "file" : "other"
            NSLog("%@-diagnostic: raw=%@ resource=%@ item=%@", logLabel, rawState, resourceState, itemState)
        }
    #endif

    /// Accepts any UUID spelling and returns its lowercase form, the on-disk spelling.
    func normalizedIdentifier(_ value: String) throws -> String {
        guard let id = UUID(uuidString: value) else { throw Failure.invalidIdentifier }
        return id.uuidString.lowercased()
    }

    func removeIfPresent(_ url: URL) throws {
        guard fileManager.fileExists(atPath: url.path) else { return }
        do {
            try fileManager.removeItem(at: url)
        } catch {
            throw Failure.cleanupFailed
        }
    }
}
