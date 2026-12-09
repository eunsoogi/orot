import Darwin
import Foundation

/// The host has no recording store: every audio source lookup fails, as for a missing recording.
/// Audio authorization is outside this test boundary.
enum RecordingFileSecurity {
    static func existingFileURL(id _: String) throws -> URL {
        throw CocoaError(.fileNoSuchFile)
    }
}

enum RecordingExportFilesHostRegressionFailure: Error {
    case cleanupFailureWasSuppressed
    case exportStartedBeforeCleanupSucceeded
    case temporaryCopyWasRemovedDespiteCleanupFailure
    case residueRemainedAfterSuccessfulCleanup
    case emptyTranscriptWasExported
    case missingRecordingWasExported
    case failedExportKeptTheSlot
    case rejectedExportLeftAFolder
}

@main
struct RecordingExportFilesHostRegression {
    static func main() {
        var cases = HostRegressionCases()
        cases.run("an empty transcript is rejected before an export folder is used", emptyTranscriptIsRejected)
        cases.run("a failed audio copy removes its folder and frees the export slot", failedAudioCopyFreesTheSlot)
        cases.run(
            "cleanup failure is reported and the active export remains locked until retry succeeds",
            needsProtectedFiles: true,
            cleanupFailureKeepsTheExportLocked,
        )
        cases.finish()
    }

    private static var exportRoot: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("OrotRecordingExports", isDirectory: true)
    }

    private static func exportDirectories() -> [String] {
        (try? FileManager.default.contentsOfDirectory(atPath: exportRoot.path)) ?? []
    }

    private static func emptyTranscriptIsRejected() throws {
        let before = exportDirectories()
        do {
            _ = try RecordingExportFiles.transcriptFile(text: " \n\t")
            throw RecordingExportFilesHostRegressionFailure.emptyTranscriptWasExported
        } catch RecordingExportFailure.emptyTranscript {
            // Rejected before the export slot is claimed.
        }
        guard exportDirectories() == before else {
            throw RecordingExportFilesHostRegressionFailure.rejectedExportLeftAFolder
        }
    }

    private static func failedAudioCopyFreesTheSlot() throws {
        // The host has no recording store, so the source lookup fails after the slot is claimed.
        for _ in 0 ..< 2 {
            do {
                _ = try RecordingExportFiles.audioCopy(recordingID: "synthetic-missing-recording")
                throw RecordingExportFilesHostRegressionFailure.missingRecordingWasExported
            } catch RecordingExportFailure.busy {
                throw RecordingExportFilesHostRegressionFailure.failedExportKeptTheSlot
            } catch let error as CocoaError where error.code == .fileNoSuchFile {
                // The failure surfaces unchanged and the second attempt is not refused as busy.
            }
        }
        guard exportDirectories().isEmpty else {
            throw RecordingExportFilesHostRegressionFailure.rejectedExportLeftAFolder
        }
    }

    private static func cleanupFailureKeepsTheExportLocked() throws {
        let fileManager = FileManager.default
        let operation = try RecordingExportFiles.transcriptFile(text: "host cleanup regression")
        let exportRoot = operation.directory.deletingLastPathComponent()

        // Removing a child requires write access to its parent; this isolated root produces a real Foundation error.
        defer {
            try? fileManager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: exportRoot.path)
            try? RecordingExportFiles.finish(operation.directory)
        }
        try fileManager.setAttributes([.posixPermissions: 0o555], ofItemAtPath: exportRoot.path)

        var cleanupError: Error?
        do {
            try RecordingExportFiles.finish(operation.directory)
        } catch {
            cleanupError = error
        }
        guard cleanupError != nil else {
            throw RecordingExportFilesHostRegressionFailure.cleanupFailureWasSuppressed
        }
        guard fileManager.fileExists(atPath: operation.directory.path) else {
            throw RecordingExportFilesHostRegressionFailure.temporaryCopyWasRemovedDespiteCleanupFailure
        }

        do {
            _ = try RecordingExportFiles.transcriptFile(text: "retry before cleanup")
            throw RecordingExportFilesHostRegressionFailure.exportStartedBeforeCleanupSucceeded
        } catch RecordingExportFailure.busy {
            // The active slot stays occupied while its sensitive temporary copy remains on disk.
        }

        try fileManager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: exportRoot.path)
        try RecordingExportFiles.finish(operation.directory)
        try RecordingExportFiles.finish(operation.directory)
        guard !fileManager.fileExists(atPath: operation.directory.path) else {
            throw RecordingExportFilesHostRegressionFailure.residueRemainedAfterSuccessfulCleanup
        }
    }
}
