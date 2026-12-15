import Foundation

/// Synthetic PCM over a single open descriptor. These cases check data, metadata and
/// lifecycle decisions. A Mac does not enforce iOS data protection when a phone locks.
enum RecordingCaptureFilesHostRegression {
    private typealias Host = RecordingBackupHost
    private typealias Failure = RecordingBackupEligibilityHostFailure

    static func register(_ cases: inout HostRegressionCases) {
        cases.run("Stop waits for unlock once and does not start a capture") {
            let files = RecordingCaptureFiles { $0() }
            var stops = 0
            files.setAvailable(false)
            files.whenAvailable { stops += 1 }
            guard stops == 0 else { throw Failure.setupFailed }
            files.setAvailable(true)
            files.setAvailable(true)
            guard stops == 1 else { throw Failure.setupFailed }
        }
        cases.run("open capture survives lock, backup and saved file changes", needsProtectedFiles: true) {
            try captureAcrossTransitions()
        }
        cases.run("a failed first protection change keeps the Stop across unlock and launch", needsProtectedFiles: true) {
            try recoverStoppedTake()
        }
        cases.run("a rejected Stop survives relaunch and is published only on retry", needsProtectedFiles: true) {
            try retryClosedTake(interruptedMove: false)
        }
        cases.run("a process exit between the private move and publication keeps the stopped take", needsProtectedFiles: true) {
            try retryClosedTake(interruptedMove: true)
        }
        cases.run("paused capture is private through unlock until explicit Stop", needsProtectedFiles: true) {
            try pausedCapture()
        }
        cases.run("next unlocked launch protects leftovers without publishing or deleting them", needsProtectedFiles: true) {
            try recoverAfterExit()
        }
    }

    private static func open(_ files: RecordingCaptureFiles) throws -> (URL, FileHandle) {
        files.setAvailable(true)
        let url = try files.reserve(id: Host.newID(), extension: "m4a")
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else { throw Failure.setupFailed }
        let writer = try FileHandle(forWritingTo: url)
        try files.protectOpen(url)
        try check(url, .completeUnlessOpen)
        return (url, writer)
    }

    private static func check(_ url: URL, _ level: FileProtectionType) throws {
        let value = try FileManager.default.attributesOfItem(atPath: url.path)[.protectionKey]
        guard value as? FileProtectionType == level else { throw Failure.protectionNotComplete("capture") }
        try Host.requireStillExcluded(url)
        try Host.requireStillExcluded(url.deletingLastPathComponent())
    }

    private static func checkCloud(_ expected: [URL]) throws {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
              let recordings = ICloudBackupFileSets.registered(applicationSupport: support).first(where: {
                  $0.id == ICloudBackupFileSets.recordings
              }), try recordings.files().map(\.name) == expected.map(\.lastPathComponent).sorted()
        else { throw Failure.setupFailed }
    }

    private static func captureAcrossTransitions() throws {
        try Host.reset()
        let files = RecordingCaptureFiles { $0() }
        let otherID = Host.newID()
        let saved = try RecordingFileSecurity.fileURL(id: otherID, extension: "caf")
        try Host.prepareExcluded([saved])
        let (url, writer) = try open(files)
        var samples = Data()
        for packet in 0 ..< 8 {
            files.setAvailable(packet % 2 == 0)
            let pcm = Data((0 ..< 120).map { UInt8((packet * 120 + $0) % 251) })
            try writer.write(contentsOf: pcm)
            samples.append(pcm)
            if packet % 2 == 0 {
                _ = try RecordingFileSecurity.existingFileURL(id: otherID)
                guard try RecordingFileSecurity.prepareForDeviceBackup() == 1 else { throw Failure.setupFailed }
                try checkCloud([saved])
                try Host.requireIncluded([saved])
            }
            try check(url, .completeUnlessOpen)
        }
        try writer.close()
        var result: Result<URL, Error>?
        files.whenAvailable { result = Result { try files.finish(url).url } }
        guard result == nil else { throw Failure.setupFailed }
        files.setAvailable(true)
        guard let published = try result?.get(), try Data(contentsOf: published) == samples,
              try RecordingFileSecurity.prepareForDeviceBackup() == 2 else { throw Failure.setupFailed }
        try checkCloud([saved, published])
        try Host.requireIncluded([saved, published])
    }

    /// The actual writer is closed in both failures. A new owner must recover
    /// the original Stop without opening the microphone or publishing on launch.
    private static func retryClosedTake(interruptedMove: Bool) throws {
        try Host.reset()
        let files = RecordingCaptureFiles { $0() }
        let (url, writer) = try open(files)
        let bytes = Data([1, 3, 5, 7])
        try writer.write(contentsOf: bytes)
        try writer.close()
        let start = Date(timeIntervalSinceReferenceDate: 100)
        let receipt = RecordingCaptureFiles.Stop(
            startedAt: start, completedAt: start.addingTimeInterval(2), durationMs: 1001, synthetic: false,
        )
        try files.stageStop(receipt, at: url)
        let saved = try RecordingFileSecurity.directory()
        if interruptedMove {
            let staged = saved.deletingLastPathComponent().appendingPathComponent(".pending-recording-\(url.lastPathComponent)")
            try FileManager.default.moveItem(at: url, to: staged)
        } else {
            let invalid = saved.appendingPathComponent("invalid.txt")
            try Data([0]).write(to: invalid)
            try Host.requireNotApplied(Host.failure { try files.finish(url) })
            try FileManager.default.removeItem(at: invalid)
            try check(url, .complete)
        }
        try checkCloud([])
        let launch = RecordingCaptureFiles { $0() }
        guard launch.takePendingStop() == nil else { throw Failure.setupFailed }
        launch.setAvailable(true)
        guard let take = launch.takePendingStop(),
              take.url.lastPathComponent == url.lastPathComponent,
              take.stop.startedAt == start, take.stop.completedAt == receipt.completedAt,
              take.stop.durationMs == receipt.durationMs,
              try Data(contentsOf: take.url) == bytes, launch.takePendingStop() == nil
        else { throw Failure.setupFailed }
        try check(take.url, .complete)
        try checkCloud([])
        try launch.stageStop(take.stop, at: take.url)
        let published = try launch.finish(take.url).url
        guard try Data(contentsOf: published) == bytes,
              !FileManager.default.fileExists(atPath: url.appendingPathExtension("stopped").path),
              try RecordingFileSecurity.prepareForDeviceBackup() == 1 else { throw Failure.setupFailed }
        try Host.requireIncluded([published])
        try checkCloud([published])
    }

    private static func recoverStoppedTake() throws {
        try Host.reset()
        let files = RecordingCaptureFiles { $0() }
        let (url, writer) = try open(files)
        let bytes = Data(repeating: 23, count: 10000)
        try writer.write(contentsOf: bytes)
        try writer.close()
        let start = Date(timeIntervalSinceReferenceDate: 42)
        let stop = RecordingCaptureFiles.Stop(
            startedAt: start, completedAt: start.addingTimeInterval(0.625), durationMs: 625, synthetic: false,
        )
        // Make the audio temporarily unavailable for the first metadata write only.
        let parked = url.appendingPathExtension("unavailable")
        let manager = FileManager.default
        try manager.moveItem(at: url, to: parked)
        guard (try? files.stageStop(stop, at: url)) == nil else { throw Failure.setupFailed }
        try manager.moveItem(at: parked, to: url)
        try check(url, .completeUnlessOpen)
        guard manager.fileExists(atPath: url.appendingPathExtension("stopped").path) else { throw Failure.setupFailed }
        files.setAvailable(false)
        files.setAvailable(true)
        try check(url, .complete)
        try checkCloud([])
        guard files.takePendingStop() == nil, try RecordingFileSecurity.prepareForDeviceBackup() == 0 else { throw Failure.setupFailed }

        let launch = RecordingCaptureFiles { $0() }
        launch.setAvailable(true)
        guard let take = launch.takePendingStop(), take.url.lastPathComponent == url.lastPathComponent,
              take.stop.startedAt == start, take.stop.completedAt == stop.completedAt, take.stop.durationMs == 625,
              try Data(contentsOf: take.url) == bytes, launch.takePendingStop() == nil else { throw Failure.setupFailed }
        try checkCloud([])
        try launch.stageStop(take.stop, at: take.url)
        let saved = try launch.finish(take.url).url
        guard try Data(contentsOf: saved) == bytes else { throw Failure.setupFailed }
        try Host.requireIncluded([saved])
        try checkCloud([saved])
    }

    private static func pausedCapture() throws {
        try Host.reset()
        let files = RecordingCaptureFiles { $0() }
        let (url, writer) = try open(files)
        try writer.write(contentsOf: Data([1, 2]))
        files.setAvailable(false)
        files.setAvailable(true)
        let other = try RecordingFileSecurity.fileURL(id: Host.newID(), extension: "m4a")
        try Host.prepareExcluded([other])
        try FileManager.default.removeItem(at: RecordingFileSecurity.directory().appendingPathComponent(other.lastPathComponent))
        guard try RecordingFileSecurity.prepareForDeviceBackup() == 0 else { throw Failure.setupFailed }
        try check(url, .completeUnlessOpen)
        try writer.write(contentsOf: Data([3, 4]))
        try writer.close()
        let saved = try files.finish(url)
        guard saved.protection == "complete", try Data(contentsOf: saved.url) == Data([1, 2, 3, 4]) else {
            throw Failure.setupFailed
        }
        try Host.requireIncluded([saved.url])
    }

    private static func recoverAfterExit() throws {
        try Host.reset()
        let old = RecordingCaptureFiles { $0() }
        let (orphan, writer) = try open(old)
        try writer.write(contentsOf: Data([5, 6]))
        old.setAvailable(false)
        try writer.close()
        let saved = try RecordingFileSecurity.fileURL(id: Host.newID(), extension: "caf")
        try Host.prepareExcluded([saved])
        let launch = RecordingCaptureFiles { $0() }
        launch.setAvailable(true)
        try check(orphan, .complete)
        guard launch.takePendingStop() == nil else { throw Failure.setupFailed }
        try checkCloud([saved])
        guard try Data(contentsOf: orphan) == Data([5, 6]),
              try RecordingFileSecurity.prepareForDeviceBackup() == 1 else { throw Failure.setupFailed }
        try Host.requireIncluded([saved])
    }
}
