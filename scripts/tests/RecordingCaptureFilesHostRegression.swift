import Foundation

/// Synthetic PCM over a single open descriptor. These cases check data, metadata and
/// lifecycle decisions. A Mac does not enforce iOS data protection when a phone locks.
enum RecordingCaptureFilesHostRegression {
    private typealias Host = RecordingBackupHost
    private typealias Failure = RecordingBackupEligibilityHostFailure

    static func register(_ cases: inout HostRegressionCases) {
        cases.run("Stop waits for unlock once and does not start a capture") {
            let files = RecordingCaptureFiles()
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
        let files = RecordingCaptureFiles()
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
                files.recover()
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

    private static func pausedCapture() throws {
        try Host.reset()
        let files = RecordingCaptureFiles()
        let (url, writer) = try open(files)
        try writer.write(contentsOf: Data([1, 2]))
        files.setAvailable(false)
        files.setAvailable(true)
        files.recover()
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
        let old = RecordingCaptureFiles()
        let (orphan, writer) = try open(old)
        try writer.write(contentsOf: Data([5, 6]))
        old.setAvailable(false)
        try writer.close()
        let saved = try RecordingFileSecurity.fileURL(id: Host.newID(), extension: "caf")
        try Host.prepareExcluded([saved])
        let launch = RecordingCaptureFiles()
        launch.setAvailable(true)
        launch.recover()
        try check(orphan, .complete)
        try checkCloud([saved])
        guard try Data(contentsOf: orphan) == Data([5, 6]),
              try RecordingFileSecurity.prepareForDeviceBackup() == 1 else { throw Failure.setupFailed }
        try Host.requireIncluded([saved])
    }
}
