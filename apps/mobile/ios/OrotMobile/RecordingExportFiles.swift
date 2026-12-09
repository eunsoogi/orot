import Foundation

struct RecordingExportOperation {
    let directory: URL
    let file: URL
}

enum RecordingExportFailure: Error {
    case busy
    case emptyTranscript
    case backupExclusionNotApplied
    case cleanupFailed
}

/// A live but unconfirmed modal still owns its temporary export until completion.
enum RecordingExportPresentationDisposition: String {
    case confirmed
    case liveButUnverified
    case unavailable
}

/// Holds a protected export until the presenting controller is dismissed and cleans it only once.
@MainActor
final class RecordingExportPresentationLifecycle {
    private let cleanup: () -> Bool
    private var didClean = false

    init(cleanup: @escaping () -> Bool) {
        self.cleanup = cleanup
    }

    func completePresentation(
        didPresent: Bool,
        controllerIsLive: Bool,
        rejectUnavailable: () -> Void,
    ) -> RecordingExportPresentationDisposition {
        guard !didPresent else { return .confirmed }
        guard !controllerIsLive else { return .liveButUnverified }
        guard finishIfNeeded() else { return .unavailable }
        rejectUnavailable()
        return .unavailable
    }

    func finishIfNeeded() -> Bool {
        guard !didClean else { return true }
        guard cleanup() else { return false }
        didClean = true
        return true
    }
}

enum RecordingExportFiles {
    /// The temporary folder rules are shared with meal photo exports (`ProtectedExportFolder`).
    private static let folder = ProtectedExportFolder(
        name: "OrotRecordingExports",
        failures: ProtectedExportFolderFailures(
            busy: RecordingExportFailure.busy,
            backupExclusionNotApplied: RecordingExportFailure.backupExclusionNotApplied,
            cleanupFailed: RecordingExportFailure.cleanupFailed,
        ),
    )
    private static let lock = NSLock()
    #if OROT_SPEECH_TRANSCRIPTION_SIMULATOR_TEST && targetEnvironment(simulator)
        private static var cancelNextForSimulator = false
    #endif

    private static var root: URL {
        folder.root
    }

    /// Temporary copies stay outside the persistent recording store and are swept on the next export after a process restart.
    private static func beginOperation() throws -> URL {
        try folder.begin()
    }

    private static func protectTemporaryFile(_ url: URL) throws {
        try folder.protect(url)
    }

    private static func verifyBackupExclusion(_ url: URL) throws {
        try folder.verifyBackupExclusion(url)
    }

    /// Only the registered dedicated Simulator fixture may use the unverified-metadata probe path.
    private static func audioExportSourceURL(recordingID: String) throws -> URL {
        #if OROT_SPEECH_TRANSCRIPTION_SIMULATOR_TEST && targetEnvironment(simulator)
            return try RecordingFileSecurity.simulatorProbeAudioExportSourceURL(id: recordingID)
        #else
            return try RecordingFileSecurity.existingFileURL(id: recordingID)
        #endif
    }

    static func audioCopy(recordingID: String) throws -> RecordingExportOperation {
        let directory = try beginOperation()
        do {
            // User recordings remain fully verified; only the registered synthetic Simulator fixture may lack readable protection metadata.
            let source = try audioExportSourceURL(recordingID: recordingID)
            let file = directory.appendingPathComponent("recording.\(source.pathExtension)")
            try FileManager.default.copyItem(at: source, to: file)
            try protectTemporaryFile(file)
            return RecordingExportOperation(directory: directory, file: file)
        } catch {
            try finish(directory)
            throw error
        }
    }

    static func transcriptFile(text: String) throws -> RecordingExportOperation {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw RecordingExportFailure.emptyTranscript
        }
        let directory = try beginOperation()
        do {
            let file = directory.appendingPathComponent("transcript.txt")
            // Apply complete protection during the atomic write so an interrupted export cannot leave weaker-protected plaintext.
            try Data(text.utf8).write(
                to: file,
                options: [.atomic, .completeFileProtection],
            )
            try protectTemporaryFile(file)
            return RecordingExportOperation(directory: directory, file: file)
        } catch {
            try finish(directory)
            throw error
        }
    }

    /// Removes the temporary copy before releasing its slot, so failed cleanup stays retryable.
    static func finish(_ directory: URL) throws {
        try folder.finish(directory)
    }

    #if OROT_SPEECH_TRANSCRIPTION_SIMULATOR_TEST && targetEnvironment(simulator)
        /// Checks the temporary export boundary; permanent recordings have a different backup policy.
        static func temporaryBackupExclusionIsMandatory() -> Bool {
            let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
            do {
                try FileManager.default.createDirectory(
                    at: directory,
                    withIntermediateDirectories: true,
                )
                defer { try? FileManager.default.removeItem(at: directory) }
                let file = directory.appendingPathComponent("probe.txt")
                try Data("synthetic export backup probe".utf8).write(to: file, options: [.atomic])
                try protectTemporaryFile(file)

                // A temporary export must reject becoming backup-eligible even though the source recording remains eligible.
                var mutableFile = file
                var values = URLResourceValues()
                values.isExcludedFromBackup = false
                try mutableFile.setResourceValues(values)
                do {
                    try verifyBackupExclusion(file)
                    return false
                } catch RecordingExportFailure.backupExclusionNotApplied {
                    return true
                }
            } catch {
                return false
            }
        }

        static func prepareSyntheticResidue() throws {
            try folder.withIdleSlot {
                if FileManager.default.fileExists(atPath: root.path) {
                    try FileManager.default.removeItem(at: root)
                }
                let directory = root.appendingPathComponent("interrupted-session", isDirectory: true)
                try FileManager.default.createDirectory(
                    at: directory,
                    withIntermediateDirectories: true,
                )
                let file = directory.appendingPathComponent("orphan.txt")
                try Data("synthetic residue".utf8).write(to: file, options: [.atomic])
                try protectTemporaryFile(file)
            }
            // This fixture models a previous process so the next operation must sweep it before sharing.
            folder.markUnprepared()
        }

        static func residueCount() -> Int {
            folder.residueCount()
        }

        static func armCancellation() {
            lock.lock()
            cancelNextForSimulator = true
            lock.unlock()
        }
    #endif

    static func consumeSimulatorCancellation() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        #if OROT_SPEECH_TRANSCRIPTION_SIMULATOR_TEST && targetEnvironment(simulator)
            let shouldCancel = cancelNextForSimulator
            cancelNextForSimulator = false
            return shouldCancel
        #else
            return false
        #endif
    }
}
