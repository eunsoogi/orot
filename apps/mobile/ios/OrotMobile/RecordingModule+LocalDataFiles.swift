import Foundation
import React

public extension RecordingModule {
    /// Runs on the recording queue, so no take can start or move while its files are removed.
    /// Nil removes everything the person saved; a list removes only those earlier leftovers.
    @objc(removeLocalDataFiles:resolver:rejecter:)
    func removeLocalDataFiles(
        _ paths: [String]?,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        workQueue.async {
            // A stopped take that waits to be saved is the person's data; an open one is not touched.
            let capturing = self.status == .recording || self.status == .interrupted
                || (self.status == .paused && self.pendingStop == nil)
            guard !capturing, !self.startInProgress, !self.stopInProgress else {
                reject("RECORDING_BUSY", "Stop recording before deleting all data.", nil)
                return
            }
            do {
                let files = try LocalDataFiles.device()
                if let paths {
                    resolve(files.remove(paths))
                    return
                }
                self.stopPlayback()
                let left = try files.removeAll()
                self.forgetTake()
                AppointmentReminderDelivery.shared.forgetAll()
                URLCache.shared.removeAllCachedResponses()
                self.forgetBackedUpFiles()
                resolve(left)
            } catch {
                // The system error may carry a private path.
                reject("LOCAL_DATA_FILES_UNAVAILABLE", "The saved files could not be read.", nil)
            }
        }
    }
}

private extension RecordingModule {
    /// The recorder must not show or save a take whose file is gone.
    func forgetTake() {
        guard status != .idle else { return }
        if let recordingURL {
            RecordingCaptureFiles.shared.abandon(recordingURL)
        }
        pendingStop = nil
        recordingID = nil
        recordingURL = nil
        startedAt = nil
        lastDurationMs = 0
        consentAcknowledged = false
        status = .idle
        emitState()
    }

    func forgetBackedUpFiles() {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { return }
        let url = support.appendingPathComponent("ICloudBackup/ledger.json")
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        var ledger = ICloudBackupLedger.load(from: url)
        ledger.forgetFiles()
        try? ledger.save(to: url)
    }
}
