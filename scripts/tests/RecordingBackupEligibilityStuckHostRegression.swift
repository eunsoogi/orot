import Foundation

/// A valid UUID-named recording whose flag still reads excluded after the store cleared it
/// (#3863, path 1). The runner compiles this file only with a generated copy of
/// `RecordingBackupEligibility.swift` whose readback answers "excluded" for `.m4a` files; the
/// shipping source is not changed. Every entry point must throw `backupEligibilityNotApplied`
/// and return no ready count. A `.caf` recording in the same build stays unaffected.
@main
struct RecordingBackupEligibilityStuckHostRegression {
    typealias Host = RecordingBackupHost

    static func main() throws {
        try Host.start()
        var cases = HostRegressionCases()
        for (index, name) in ["directory()", "prepareForDeviceBackup()", "protect", "existingFileURL"].enumerated() {
            cases.run("a flag that stays excluded makes \(name) throw backupEligibilityNotApplied", needsProtectedFiles: true) {
                try Host.reset()
                let id = Host.newID()
                let file = try RecordingFileSecurity.fileURL(id: id, extension: "m4a")
                try Host.prepareExcluded([file])
                let entryPoint = Host.entryPoints(for: file, id: id)[index].1
                try Host.requireNotApplied(Host.failure(of: entryPoint))
            }
        }
        cases.run("control: the forced readback leaves a .caf recording eligible", needsProtectedFiles: true) {
            try Host.reset()
            let file = try RecordingFileSecurity.fileURL(id: Host.newID(), extension: "caf")
            try Host.prepareExcluded([file])
            let count = try RecordingFileSecurity.prepareForDeviceBackup()
            guard count == 1 else { throw RecordingBackupEligibilityHostFailure.unexpectedCount(count) }
            try Host.requireIncluded([file])
        }
        cases.finish()
    }
}
