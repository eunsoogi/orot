import AVFoundation
import Foundation
import React

public extension RecordingModule {
    /// Registers audio-route changes and serializes player recovery with native playback operations.
    func observePlaybackRouteChanges() {
        observers.append(NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: AVAudioSession.sharedInstance(),
            queue: nil,
        ) { [weak self] notification in
            guard
                let rawValue = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                let reason = AVAudioSession.RouteChangeReason(rawValue: rawValue)
            else { return }
            self?.workQueue.async { [weak self] in self?.handlePlaybackRouteChange(reason) }
        })
    }

    func handlePlaybackRouteChange(_ reason: AVAudioSession.RouteChangeReason) {
        guard reason == .oldDeviceUnavailable, playbackPlayer != nil else { return }
        stopPlayback(
            code: "RECORDING_PLAYBACK_ROUTE_CHANGED",
            message: "The audio route changed. Reconnect your audio device and try again.",
        )
    }

    /// Publishes the native player clock so saved-recording controls do not guess from wall time.
    func emitPlaybackState() {
        let state: NSDictionary = if let player = playbackPlayer, let playbackRecordingID {
            [
                "status": "playing",
                "recordingId": playbackRecordingID,
                "positionMs": max(0, Int((player.currentTime * 1000).rounded())),
                "seekID": (playbackResult?["seekID"] as? String) ?? "",
                "seekEndMs": playbackEndMs ?? 0,
                "durationMs": max(0, Int((player.duration * 1000).rounded())),
            ] as NSDictionary
        } else {
            ["status": "idle", "recordingId": NSNull(), "positionMs": 0, "durationMs": 0] as NSDictionary
        }
        DispatchQueue.main.async { [weak self] in
            self?.sendEvent(withName: "RecordingPlaybackStateChanged", body: state)
        }
    }

    @objc(seekRecordingPlayback:seekID:positionMs:resolver:rejecter:)
    func seekRecordingPlayback(
        _ recordingID: String, seekID: String, positionMs: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        workQueue.async {
            resolve(self.seekCurrentPlayback(recordingID, seekID: seekID, position: positionMs.doubleValue))
        }
    }

    @objc(getState:rejecter:)
    func getState(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        workQueue.async {
            self.restorePendingStop()
            resolve(self.snapshot())
        }
    }

    @objc(startRecording:resolver:rejecter:)
    func startRecording(
        _ acknowledged: Bool,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        workQueue.async {
            self.restorePendingStop()
            self.stopPlayback()
            guard acknowledged else {
                reject("RECORDING_CONSENT_REQUIRED", "Recording consent must be acknowledged first.", nil)
                return
            }
            guard self.status == .idle || self.status == .completed else {
                reject("RECORDING_ALREADY_ACTIVE", "Stop the current recording before starting another.", nil)
                return
            }
            guard !self.startInProgress else {
                reject("RECORDING_ALREADY_ACTIVE", "A recording start is already in progress.", nil)
                return
            }
            let token: AudioSessionOwnership.Token
            do {
                token = try self.reserveCaptureAudio()
            } catch {
                reject("RECORDING_BUSY", "Audio is in use by another activity.", error as NSError)
                return
            }
            self.startInProgress = true
            self.consentAcknowledged = true
            #if DEBUG && targetEnvironment(simulator)
                if self.syntheticCaptureRequested {
                    self.syntheticCaptureRequested = false
                    do {
                        try self.startSyntheticRecording(resolve: resolve, reject: reject)
                    } catch {
                        self.rejectStart(error, reject: reject)
                    }
                    return
                }
            #endif
            self.requestMicrophonePermission { granted in
                self.workQueue.async {
                    guard self.startInProgress, self.captureAudioToken == token else {
                        reject("RECORDING_START_CANCELLED", "Recording start was cancelled.", nil)
                        return
                    }
                    guard granted else {
                        self.startInProgress = false
                        self.consentAcknowledged = false
                        self.releaseCaptureAudio()
                        self.emitState()
                        reject("RECORDING_MICROPHONE_PERMISSION_DENIED", "Microphone permission was not granted.", nil)
                        return
                    }
                    do {
                        try self.startMicrophoneRecording(resolve: resolve, reject: reject)
                    } catch {
                        self.rejectStart(error, reject: reject)
                    }
                }
            }
        }
    }

    @objc(resumeRecording:rejecter:)
    func resumeRecording(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        workQueue.async {
            guard self.consentAcknowledged else {
                reject("RECORDING_CONSENT_REQUIRED", "Recording consent is required.", nil)
                return
            }
            guard self.status == .paused || self.status == .interrupted else {
                reject("RECORDING_NOT_PAUSED", "Only a paused recording can be resumed.", nil)
                return
            }
            #if DEBUG && targetEnvironment(simulator)
                if self.syntheticCapture != nil {
                    self.status = .recording
                    self.startTimer()
                    self.emitState()
                    resolve(self.snapshot())
                    return
                }
            #endif
            do {
                guard let token = self.captureAudioToken else { throw AudioSessionOwnership.Failure.stale }
                try AudioSessionOwnership.shared.activate(token, category: .record, mode: .default)
            } catch {
                reject("RECORDING_AUDIO_SESSION_FAILED", error.localizedDescription, error as NSError)
                return
            }
            guard let recorder = self.recorder, recorder.record() else {
                self.deactivateAudioSession()
                reject("RECORDING_RESUME_FAILED", "The audio recorder could not resume.", nil)
                return
            }
            self.wasInterrupted = false
            RecordingCaptureDiagnostics.emit(.resumed, clockMs: self.currentDurationMs())
            self.status = .recording
            self.startTimer()
            self.emitState()
            resolve(self.snapshot())
        }
    }

    @objc(stopRecording:rejecter:)
    func stopRecording(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        workQueue.async {
            guard !self.stopInProgress else {
                reject("RECORDING_BUSY", "This take is already being saved.", nil)
                return
            }
            guard self.consentAcknowledged || self.pendingStop != nil else {
                reject("RECORDING_CONSENT_REQUIRED", "Recording consent is required.", nil)
                return
            }
            guard
                self.status == .recording || self.status == .paused || self.status == .interrupted,
                let identifier = self.recordingID,
                let url = self.recordingURL,
                let startDate = self.startedAt
            else {
                reject("RECORDING_NOT_ACTIVE", "There is no recording to stop.", nil)
                return
            }

            self.stopInProgress = true
            self.lastDurationMs = self.currentDurationMs()
            RecordingCaptureDiagnostics.emit(.stopping, clockMs: self.lastDurationMs)
            self.stopTimer()
            self.recorder?.stop()
            self.recorder = nil
            RecordingCaptureDiagnostics.emit(.stopped, clockMs: self.lastDurationMs, fileURL: url)
            let allowUnverifiedProtectionForSimulator: Bool
            #if DEBUG && targetEnvironment(simulator)
                allowUnverifiedProtectionForSimulator = self.syntheticCapture != nil
                self.syntheticCapture?.close()
                self.syntheticCapture = nil
            #else
                allowUnverifiedProtectionForSimulator = false
            #endif

            // Close now. A second Stop or resume must not consume a pending save.
            self.status = .paused
            self.consentAcknowledged = false
            self.wasInterrupted = false
            self.releaseCaptureAudio()
            let stop = self.pendingStop ?? RecordingCaptureFiles.Stop(
                startedAt: startDate, completedAt: Date(), durationMs: self.lastDurationMs, synthetic: allowUnverifiedProtectionForSimulator,
            )
            self.pendingStop = stop
            self.publishWhenUnlocked {
                try RecordingCaptureFiles.shared.stageStop(stop, at: url)
                let saved = try RecordingCaptureFiles.shared.finish(url, synthetic: stop.synthetic)
                self.pendingStop = nil
                self.stopInProgress = false
                self.recordingURL = saved.url
                self.status = .completed
                self.emitState()
                resolve([
                    "id": identifier,
                    "durationMs": self.lastDurationMs,
                    "startedAt": Self.timestamp(startDate),
                    "completedAt": Self.timestamp(stop.completedAt),
                    "fileProtection": saved.protection,
                    "excludedFromBackup": false,
                ] as NSDictionary)
            } fail: {
                self.stopInProgress = false
                self.emitState()
                reject("RECORDING_FILE_MISSING", "The completed recording could not be secured.", nil)
            }
        }
    }
}
