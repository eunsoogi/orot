import Darwin
import Foundation

/// Shipping recording store with synthetic files in a scratch home (#3863). The runner sets
/// CFFIXED_USER_HOME, so Application Support resolves inside the scratch directory; the
/// test refuses to run anywhere else. Every check reads the flag through a fresh URL in this
/// process and again in a second process.
enum RecordingBackupEligibilityHostFailure: Error {
    case unsafeApplicationSupport
    case setupNotExcluded
    case excludedAfterReturn(String)
    case excludedInSecondProcess(String)
    case protectionNotComplete(String)
    case unexpectedCount(Int)
    case unreadableRecordingWasReported
}

@main
struct RecordingBackupEligibilityHostRegression {
    static func main() throws {
        if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--read" {
            try print(excluded(CommandLine.arguments[2]) ? "excluded" : "included")
            exit(EXIT_SUCCESS)
        }
        try requireScratchHome()
        var cases = HostRegressionCases()
        cases.run("one recording excluded moments earlier is included after directory()", needsProtectedFiles: true) {
            try reset()
            let file = try RecordingFileSecurity.fileURL(id: newID(), extension: "m4a")
            try prepareExcluded([file])
            _ = try RecordingFileSecurity.directory()
            try requireIncluded([file])
        }
        cases.run("control: two recordings excluded moments earlier are included after directory()", needsProtectedFiles: true) {
            try reset()
            let root = try RecordingFileSecurity.directory()
            let files = ["m4a", "caf"].map { root.appendingPathComponent("\(newID()).\($0)") }
            try prepareExcluded(files)
            _ = try RecordingFileSecurity.directory()
            try requireIncluded(files)
        }
        cases.run("prepareForDeviceBackup() reports one recording only once it is included", needsProtectedFiles: true) {
            try reset()
            let file = try RecordingFileSecurity.fileURL(id: newID(), extension: "m4a")
            try prepareExcluded([file])
            let count = try RecordingFileSecurity.prepareForDeviceBackup()
            guard count == 1 else { throw RecordingBackupEligibilityHostFailure.unexpectedCount(count) }
            try requireIncluded([file])
        }
        cases.run("protect() includes a recording excluded moments earlier", needsProtectedFiles: true) {
            try reset()
            let file = try RecordingFileSecurity.fileURL(id: newID(), extension: "m4a")
            try prepareExcluded([file])
            _ = try RecordingFileSecurity.protect(file)
            try requireIncluded([file])
        }
        cases.run("an entry that cannot be made eligible is rejected and not reported", needsProtectedFiles: true) {
            try reset()
            let root = try RecordingFileSecurity.directory()
            try Data([1]).write(to: root.appendingPathComponent("not-a-recording.m4a"))
            do {
                _ = try RecordingFileSecurity.prepareForDeviceBackup()
                throw RecordingBackupEligibilityHostFailure.unreadableRecordingWasReported
            } catch RecordingFileSecurityError.backupEligibilityNotApplied {}
        }
        // A flag write the system refuses stays the raw error it always was (contract item 3).
        cases.run("a recording whose flag write fails is not reported", needsProtectedFiles: true) {
            try reset()
            let file = try RecordingFileSecurity.fileURL(id: newID(), extension: "m4a")
            try prepareExcluded([file])
            guard chmod(file.path, 0o444) == 0 else { throw RecordingBackupEligibilityHostFailure.setupNotExcluded }
            defer { chmod(file.path, 0o600) }
            do {
                _ = try RecordingFileSecurity.prepareForDeviceBackup()
                throw RecordingBackupEligibilityHostFailure.unreadableRecordingWasReported
            } catch RecordingBackupEligibilityHostFailure.unreadableRecordingWasReported {
                throw RecordingBackupEligibilityHostFailure.unreadableRecordingWasReported
            } catch {}
        }
        cases.finish()
    }

    private static func requireScratchHome() throws {
        guard let home = ProcessInfo.processInfo.environment["CFFIXED_USER_HOME"], home.hasPrefix("/"),
              let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
              support.standardizedFileURL.path.hasPrefix(URL(fileURLWithPath: home).standardizedFileURL.path + "/")
        else { throw RecordingBackupEligibilityHostFailure.unsafeApplicationSupport }
    }

    /// Empties the scratch compartment without the store, which rejects leftovers of earlier cases.
    private static func reset() throws {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { throw RecordingBackupEligibilityHostFailure.unsafeApplicationSupport }
        let root = support.appendingPathComponent("Recordings", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        for entry in try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) {
            try FileManager.default.removeItem(at: entry)
        }
    }

    private static func newID() -> String {
        UUID().uuidString.lowercased()
    }

    /// The reported setup: synthetic bytes, excluded from backup, weaker protection.
    private static func prepareExcluded(_ files: [URL]) throws {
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
            guard try excluded(file.path) else { throw RecordingBackupEligibilityHostFailure.setupNotExcluded }
        }
    }

    private static func requireIncluded(_ files: [URL]) throws {
        for file in files {
            let name = file.pathExtension
            let protection = try FileManager.default.attributesOfItem(atPath: file.path)[.protectionKey]
            guard protection as? FileProtectionType == .complete else {
                throw RecordingBackupEligibilityHostFailure.protectionNotComplete(name)
            }
            guard try !excluded(file.path) else { throw RecordingBackupEligibilityHostFailure.excludedAfterReturn(name) }
        }
        // A second process sees only what reached the disk, after this process has stopped writing.
        for file in files {
            let pipe = Pipe()
            let reader = Process()
            reader.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
            reader.arguments = ["--read", file.path]
            reader.standardOutput = pipe
            try reader.run()
            reader.waitUntilExit()
            let answer = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            guard answer == "included\n" else {
                throw RecordingBackupEligibilityHostFailure.excludedInSecondProcess(file.pathExtension)
            }
        }
    }

    private static func excluded(_ path: String) throws -> Bool {
        try URL(fileURLWithPath: path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup != false
    }
}
