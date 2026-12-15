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
        cases.run("an unverified Stop stays private and retryable after the staging move", needsProtectedFiles: true) {
            try Host.reset()
            let files = RecordingCaptureFiles { $0() }
            files.setAvailable(true)
            let url = try files.reserve(id: Host.newID(), extension: "m4a")
            let bytes = Data([1, 2, 3])
            try bytes.write(to: url)
            try files.protectOpen(url)
            let now = Date()
            let stop = RecordingCaptureFiles.Stop(startedAt: now, completedAt: now, durationMs: 625, synthetic: false)
            try files.stageStop(stop, at: url)
            try Host.requireNotApplied(Host.failure { try files.finish(url) })
            try Host.requireStillExcluded(url)
            let support = url.deletingLastPathComponent().deletingLastPathComponent()
            let launch = RecordingCaptureFiles { $0() }
            launch.setAvailable(true)
            let sets = ICloudBackupFileSets.registered(applicationSupport: support)
            let recordings = sets.first { $0.id == ICloudBackupFileSets.recordings }
            guard let cloud = recordings, try cloud.files().isEmpty,
                  try RecordingFileSecurity.prepareForDeviceBackup() == 0,
                  let recovered = launch.takePendingStop(), recovered.url.lastPathComponent == url.lastPathComponent,
                  recovered.stop.durationMs == 625, try Data(contentsOf: recovered.url) == bytes
            else { throw RecordingBackupEligibilityHostFailure.setupFailed }
        }
        cases.finish()
    }
}
