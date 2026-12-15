import Darwin
import Foundation

/// Shipping recording store and backup eligibility, unchanged (#3863). A recording excluded
/// moments earlier must read as included once the store returns, and a flag write that the
/// system refuses must reach the caller as the same raw error as before.
@main
struct RecordingBackupEligibilityHostRegression {
    typealias Host = RecordingBackupHost

    static func main() throws {
        try Host.start()
        var cases = HostRegressionCases()
        if CommandLine.arguments.dropFirst().first == "--capture" {
            RecordingCaptureFilesHostRegression.register(&cases)
            cases.finish()
        }
        cases.run("one recording excluded moments earlier is included after directory()", needsProtectedFiles: true) {
            try Host.reset()
            let file = try RecordingFileSecurity.fileURL(id: Host.newID(), extension: "m4a")
            try Host.prepareExcluded([file])
            _ = try RecordingFileSecurity.directory()
            try Host.requireIncluded([file])
        }
        cases.run("control: two recordings excluded moments earlier are included after directory()", needsProtectedFiles: true) {
            try Host.reset()
            let root = try RecordingFileSecurity.directory()
            let files = ["m4a", "caf"].map { root.appendingPathComponent("\(Host.newID()).\($0)") }
            try Host.prepareExcluded(files)
            _ = try RecordingFileSecurity.directory()
            try Host.requireIncluded(files)
        }
        cases.run("prepareForDeviceBackup() reports one recording only once it is included", needsProtectedFiles: true) {
            try Host.reset()
            let file = try RecordingFileSecurity.fileURL(id: Host.newID(), extension: "m4a")
            try Host.prepareExcluded([file])
            let count = try RecordingFileSecurity.prepareForDeviceBackup()
            guard count == 1 else { throw RecordingBackupEligibilityHostFailure.unexpectedCount(count) }
            try Host.requireIncluded([file])
        }
        cases.run("protect() includes a recording excluded moments earlier", needsProtectedFiles: true) {
            try Host.reset()
            let file = try RecordingFileSecurity.fileURL(id: Host.newID(), extension: "m4a")
            try Host.prepareExcluded([file])
            _ = try RecordingFileSecurity.protect(file)
            try Host.requireIncluded([file])
        }
        // Rejected by name before any flag is read; this is not evidence for a stuck flag.
        cases.run("an entry that is not a UUID-named recording is rejected by name", needsProtectedFiles: true) {
            try Host.reset()
            let root = try RecordingFileSecurity.directory()
            try Data([1]).write(to: root.appendingPathComponent("not-a-recording.m4a"))
            try Host.requireNotApplied(Host.failure { try RecordingFileSecurity.prepareForDeviceBackup() })
        }
        // A refused flag write stays the raw Cocoa error, as on main; it is never remapped.
        for index in 0 ..< 4 {
            let name = ["directory()", "prepareForDeviceBackup()", "protect", "existingFileURL"][index]
            cases.run("a refused flag write reaches \(name) as the raw Cocoa error", needsProtectedFiles: true) {
                try Host.reset()
                let id = Host.newID()
                let file = try RecordingFileSecurity.fileURL(id: id, extension: "m4a")
                try Host.prepareExcluded([file])
                guard chmod(file.path, 0o444) == 0 else { throw RecordingBackupEligibilityHostFailure.setupFailed }
                defer { chmod(file.path, 0o600) }
                let entryPoint = Host.entryPoints(for: file, id: id)[index].1
                try Host.requireRawWriteRefusal(Host.failure(of: entryPoint))
                try Host.requireStillExcluded(file)
            }
        }
        cases.finish()
    }
}
