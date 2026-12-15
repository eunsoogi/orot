import Darwin
import Foundation

/// Shared setup for the recording backup eligibility host regressions (#3863). The runner sets
/// CFFIXED_USER_HOME, so Application Support resolves inside a scratch directory; every case
/// refuses to run anywhere else. Files are synthetic, and the flag is always read through a
/// fresh URL, in this process and in a second one.
enum RecordingBackupEligibilityHostFailure: Error {
    case unsafeApplicationSupport
    case setupFailed
    case excludedAfterReturn(String)
    case excludedInSecondProcess(String)
    case includedAfterFailure(String)
    case protectionNotComplete(String)
    case unexpectedCount(Int)
    case readyCountReturned(Int)
    case unexpectedError(String)
}

enum RecordingBackupHost {
    /// Answers a second-process readback request and exits; otherwise checks the scratch home.
    static func start() throws {
        if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--read" {
            try print(excluded(CommandLine.arguments[2]) ? "excluded" : "included")
            exit(EXIT_SUCCESS)
        }
        guard let home = ProcessInfo.processInfo.environment["CFFIXED_USER_HOME"], home.hasPrefix("/"),
              let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
              support.standardizedFileURL.path.hasPrefix(URL(fileURLWithPath: home).standardizedFileURL.path + "/")
        else { throw RecordingBackupEligibilityHostFailure.unsafeApplicationSupport }
    }

    /// Empties the scratch compartment without the store, which rejects leftovers of earlier cases.
    static func reset() throws {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { throw RecordingBackupEligibilityHostFailure.unsafeApplicationSupport }
        let root = support.appendingPathComponent("Recordings", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        for entry in try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) {
            chmod(entry.path, 0o600)
            try FileManager.default.removeItem(at: entry)
        }
    }

    static func newID() -> String {
        UUID().uuidString.lowercased()
    }

    /// The reported setup: synthetic bytes, excluded from backup, weaker protection.
    static func prepareExcluded(_ files: [URL]) throws {
        for file in files {
            var mutable = file
            try Data([1, 2]).write(to: file)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try mutable.setResourceValues(values)
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                ofItemAtPath: file.path,
            )
            guard try excluded(file.path) else { throw RecordingBackupEligibilityHostFailure.setupFailed }
        }
    }

    static func requireIncluded(_ files: [URL]) throws {
        for file in files {
            let name = file.pathExtension
            let protection = try FileManager.default.attributesOfItem(atPath: file.path)[.protectionKey]
            guard protection as? FileProtectionType == .complete else {
                throw RecordingBackupEligibilityHostFailure.protectionNotComplete(name)
            }
            guard try !excluded(file.path) else { throw RecordingBackupEligibilityHostFailure.excludedAfterReturn(name) }
            guard try secondProcessReads(file) == "included" else {
                throw RecordingBackupEligibilityHostFailure.excludedInSecondProcess(name)
            }
        }
    }

    /// After a failure the file must still read excluded, so nothing reports it as ready.
    static func requireStillExcluded(_ file: URL) throws {
        guard try excluded(file.path), try secondProcessReads(file) == "excluded" else {
            throw RecordingBackupEligibilityHostFailure.includedAfterFailure(file.pathExtension)
        }
    }

    /// Runs one store entry point and returns its error. A returned ready count fails the case.
    static func failure(of entryPoint: () throws -> Any) throws -> Error {
        let result: Any
        do {
            result = try entryPoint()
        } catch {
            return error
        }
        if let count = result as? Int {
            throw RecordingBackupEligibilityHostFailure.readyCountReturned(count)
        }
        throw RecordingBackupEligibilityHostFailure.unexpectedError("no error")
    }

    /// Exactly `backupEligibilityNotApplied`, nothing else.
    static func requireNotApplied(_ error: Error) throws {
        guard case RecordingFileSecurityError.backupEligibilityNotApplied? = error as? RecordingFileSecurityError else {
            throw RecordingBackupEligibilityHostFailure.unexpectedError(describe(error))
        }
    }

    /// The raw Cocoa write error the system reported, never a store error.
    static func requireRawWriteRefusal(_ error: Error) throws {
        let raw = error as NSError
        guard !(error is RecordingFileSecurityError),
              raw.domain == NSCocoaErrorDomain,
              raw.code == CocoaError.fileWriteUnknown.rawValue
        else { throw RecordingBackupEligibilityHostFailure.unexpectedError(describe(error)) }
    }

    /// Store entry points that a caller can reach; each one must fail the same way.
    static func entryPoints(for file: URL, id: String) -> [(String, () throws -> Any)] {
        [
            ("directory()", { try RecordingFileSecurity.directory() }),
            ("prepareForDeviceBackup()", { try RecordingFileSecurity.prepareForDeviceBackup() }),
            ("protect", { try RecordingFileSecurity.protect(file) }),
            ("existingFileURL", { try RecordingFileSecurity.existingFileURL(id: id) }),
        ]
    }

    static func excluded(_ path: String) throws -> Bool {
        try URL(fileURLWithPath: path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup != false
    }

    /// Error kind only: errors from the file system can carry private paths.
    private static func describe(_ error: Error) -> String {
        let raw = error as NSError
        return "\(type(of: error)) \(raw.domain) \(raw.code)"
    }

    private static func secondProcessReads(_ file: URL) throws -> String {
        let pipe = Pipe()
        let reader = Process()
        reader.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
        reader.arguments = ["--read", file.path]
        reader.standardOutput = pipe
        try reader.run()
        reader.waitUntilExit()
        return String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            .trimmingCharacters(in: .newlines)
    }
}
