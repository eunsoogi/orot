import AVFoundation
import Foundation
import OSLog
import React

extension RecordingModule {
    /// Called only by the delegate's work-queue hop; stale recorder callbacks cannot pause a newer session.
    func handleRecorderEncodeError(_ recorder: AVAudioRecorder) {
        dispatchPrecondition(condition: .onQueue(workQueue))
        guard self.recorder === recorder, status == .recording else { return }
        RecordingCaptureDiagnostics.emit(.encodeFailed, clockMs: currentDurationMs())
        recorder.pause()
        deactivateAudioSession()
        status = .paused
        stopTimer()
        emitState()
    }

    func startMicrophoneRecording(
        resolve: @escaping RCTPromiseResolveBlock,
        reject _: @escaping RCTPromiseRejectBlock,
    ) throws {
        let identifier = UUID().uuidString.lowercased()
        let url = try RecordingStartDiagnostic.run(.fileLocation) {
            try RecordingCaptureFiles.shared.reserve(id: identifier, extension: "m4a")
        }
        pendingRecordingURL = url
        guard let token = captureAudioToken else { throw AudioSessionOwnership.Failure.stale }
        try RecordingStartDiagnostic.run(.sessionCategory) {
            try RecordingStartDiagnostic.run(.sessionActivation) {
                try AudioSessionOwnership.shared.activate(token, category: .record, mode: .default)
            }
        }
        let recorder = try RecordingStartDiagnostic.run(.recorderInitialization) {
            try AVAudioRecorder(url: url, settings: [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 44100,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 64000,
                AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
            ])
        }
        recorder.delegate = captureDelegate
        // Meter only the consented local microphone session; no audio samples cross the bridge.
        recorder.isMeteringEnabled = true
        try RecordingStartDiagnostic.run(.recorderPreparation) {
            guard recorder.prepareToRecord() else { throw RecordingModuleError.prepareFailed }
        }
        try RecordingStartDiagnostic.run(.fileProtection) { try RecordingCaptureFiles.shared.protectOpen(url) }
        try RecordingStartDiagnostic.run(.recorderStart) {
            guard recorder.record() else { throw RecordingModuleError.startFailed }
        }
        self.recorder = recorder
        RecordingCaptureDiagnostics.emit(.started, clockMs: Int(recorder.currentTime * 1000))
        beginSession(identifier: identifier, url: url)
        resolve(snapshot())
    }

    #if DEBUG && targetEnvironment(simulator)
        func startSyntheticRecording(
            resolve: @escaping RCTPromiseResolveBlock,
            reject _: @escaping RCTPromiseRejectBlock,
        ) throws {
            let identifier = UUID().uuidString.lowercased()
            if syntheticStartFailurePoint == "beforeFileURL" {
                syntheticStartFailurePoint = nil
                throw RecordingModuleError.syntheticStartFailure
            }
            let url = try RecordingCaptureFiles.shared.reserve(id: identifier, extension: "caf")
            pendingRecordingURL = url
            let capture = try RecordingSyntheticCapture(url: url)
            syntheticCapture = capture
            if syntheticStartFailurePoint == "afterFileCreated" {
                syntheticStartFailurePoint = nil
                throw RecordingModuleError.syntheticStartFailure
            }
            try RecordingCaptureFiles.shared.protectOpen(url, synthetic: true)
            beginSession(identifier: identifier, url: url)
            resolve(snapshot())
        }
    #endif

    func registerPendingStop() {
        RecordingCaptureFiles.shared.whenAvailable { [weak self] in
            self?.workQueue.async { [weak self] in self?.restorePendingStop() }
        }
    }

    func restorePendingStop() {
        guard status == .idle, !startInProgress, let take = RecordingCaptureFiles.shared.takePendingStop() else { return }
        recordingID = take.url.deletingPathExtension().lastPathComponent
        recordingURL = take.url
        startedAt = take.stop.startedAt
        lastDurationMs = take.stop.durationMs
        pendingStop = take.stop
        consentAcknowledged = false
        status = .paused
        emitState()
    }

    func publishWhenUnlocked(_ publish: @escaping () throws -> Void, fail: @escaping () -> Void) {
        let files = RecordingCaptureFiles.shared
        files.whenAvailable {
            self.workQueue.async {
                do {
                    try publish()
                } catch {
                    if files.isAvailable {
                        fail()
                    } else {
                        self.publishWhenUnlocked(publish, fail: fail)
                    }
                }
            }
        }
    }

    func beginSession(identifier: String, url: URL) {
        recordingID = identifier
        recordingURL = url
        startedAt = Date()
        pendingRecordingURL = nil
        startInProgress = false
        lastDurationMs = 0
        status = .recording
        startTimer()
        emitState()
    }

    func requestMicrophonePermission(_ completion: @escaping (Bool) -> Void) {
        DispatchQueue.main.async {
            let reply: (Bool) -> Void = { granted in
                RecordingCaptureDiagnostics.emit(granted ? .permissionGranted : .permissionDenied)
                completion(granted)
            }
            if #available(iOS 17.0, *) {
                RecordingCaptureDiagnostics.emit(AVAudioApplication.shared.recordPermission == .undetermined ? .permissionFirst : .permissionKnown)
                AVAudioApplication.requestRecordPermission(completionHandler: reply)
            } else {
                RecordingCaptureDiagnostics.emit(AVAudioSession.sharedInstance().recordPermission == .undetermined ? .permissionFirst : .permissionKnown)
                AVAudioSession.sharedInstance().requestRecordPermission(reply)
            }
        }
    }
}

/// Capture setup distinguishes preparation, start and the explicit synthetic failure probe.
enum RecordingModuleError: LocalizedError {
    case prepareFailed
    case startFailed
    case syntheticStartFailure

    var errorDescription: String? {
        switch self {
        case .prepareFailed: "The audio recorder could not prepare its local file."
        case .startFailed: "The audio recorder could not start."
        case .syntheticStartFailure: "The synthetic recording failure probe was triggered."
        }
    }
}

/// AVFoundation can deliver errors on another thread. This immutable adapter invokes its closure
/// only on the recording queue; the closure weakly captures the queue-confined module. It owns no
/// mutable capture state and does not make the RCTEventEmitter itself Sendable.
final class RecordingCaptureDelegate: NSObject, AVAudioRecorderDelegate, @unchecked Sendable {
    private let queue: DispatchQueue
    private let onError: (AVAudioRecorder) -> Void

    init(queue: DispatchQueue, onError: @escaping (AVAudioRecorder) -> Void) {
        self.queue = queue
        self.onError = onError
    }

    func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        RecordingCaptureDiagnostics.emit(flag ? .finished : .finishFailed, fileURL: recorder.url)
    }

    func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error _: Error?) {
        queue.async { self.onError(recorder) }
    }
}

/// Start diagnostics contain only fixed stages/reasons and a numeric system code, never a path or audio.
private struct RecordingStartDiagnostic: LocalizedError {
    enum Stage: String {
        case fileLocation = "file_location"
        case sessionCategory = "session_category"
        case sessionActivation = "session_activation"
        case recorderInitialization = "recorder_initialization"
        case recorderPreparation = "recorder_preparation"
        case fileProtection = "file_protection"
        case recorderStart = "recorder_start"
    }

    let stage: Stage
    let reason: String
    let systemCode: Int
    var errorDescription: String? {
        "Recording start failed: stage=\(stage.rawValue) reason=\(reason) code=\(systemCode)"
    }

    static func run<T>(_ stage: Stage, operation: () throws -> T) throws -> T {
        do {
            return try operation()
        } catch {
            let failure = Self(stage: stage, reason: classify(error), systemCode: (error as NSError).code)
            let logger = Logger(subsystem: "com.orot.mobile.recording", category: "start")
            logger.error("Recording start failed stage=\(failure.stage.rawValue, privacy: .public) reason=\(failure.reason, privacy: .public) code=\(failure.systemCode, privacy: .public)")
            // The bridge receives a sanitized error too; the original may carry a private file URL.
            throw failure
        }
    }

    private static func classify(_ error: Error) -> String {
        if let security = error as? RecordingFileSecurityError {
            return switch security {
            case .directoryUnavailable: "directory_unavailable"
            case .invalidIdentifier: "invalid_identifier"
            case .recordingNotFound: "recording_not_found"
            case .invalidAudioFile: "invalid_audio_file"
            case .protectionNotApplied: "protection_not_applied"
            case .backupEligibilityNotApplied: "backup_eligibility_not_applied"
            }
        }
        if let recording = error as? RecordingModuleError {
            return switch recording {
            case .prepareFailed: "recorder_prepare_failed"
            case .startFailed: "recorder_start_failed"
            case .syntheticStartFailure: "synthetic_start_failure"
            }
        }
        return switch (error as NSError).domain {
        case NSCocoaErrorDomain, NSPOSIXErrorDomain: "filesystem_error"
        case NSOSStatusErrorDomain: "audio_system_error"
        case AVFoundationErrorDomain: "audio_framework_error"
        default: "unclassified_error"
        }
    }
}
