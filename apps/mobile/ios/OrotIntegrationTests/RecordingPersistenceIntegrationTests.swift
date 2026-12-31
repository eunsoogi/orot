import AVFoundation
import Foundation
@testable import Orot
import React
import UIKit
import XCTest

/// The host runs these phases separately. SQL and export residue must cross an actual process boundary without an AX session.
final class RecordingPersistenceIntegrationTests: OrotFailFastTestCase {
    func testSeedCorrectionDeletionAndInterruptedExport() async throws {
        let result = try await operation("recording-persistence-seed")
        XCTAssertEqual(result["memoryInvalidation"] as? String, "passed")
        XCTAssertEqual(result["deletionCommitted"] as? Bool, true)
        XCTAssertEqual(result["syntheticRecognition"] as? Bool, true)
        // Exercise the actual module's presentation, dismissal, Promise and cleanup, not just its one-shot flag.
        try await cancelTranscriptExport()
        XCTAssertEqual(RecordingExportFiles.residueCount(), 0)
        try RecordingExportFiles.prepareSyntheticResidue()
        XCTAssertEqual(RecordingExportFiles.residueCount(), 1)
        try attach(result, name: "recording-persistence-seeded")
    }

    func testReadCorrectionDeletionAndCleanInterruptedExportInNewProcess() async throws {
        let text = try XCTUnwrap(ProcessInfo.processInfo.environment["OROT_RECORDING_BASELINE"])
        let baseline = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])
        XCTAssertNotEqual(baseline["processIdentifier"] as? Int, Int(ProcessInfo.processInfo.processIdentifier))
        let expected = try XCTUnwrap(baseline["result"] as? [String: Any])
        let result = try await operation("recording-persistence-read", parameters: expected)
        XCTAssertEqual(try XCTUnwrap(result["retained"] as? NSDictionary), try XCTUnwrap(expected["retained"] as? NSDictionary))
        XCTAssertEqual(result["deletedSourceId"] as? String, expected["deletedSourceId"] as? String)
        XCTAssertEqual(result["deletionAbsent"] as? Bool, true)
        XCTAssertEqual(result["retainedCleaned"] as? Bool, true)
        XCTAssertEqual(RecordingExportFiles.residueCount(), 1)
        // The first export in this process must sweep the interrupted copy, then clean its own cancelled copy.
        try await cancelTranscriptExport()
        XCTAssertEqual(RecordingExportFiles.residueCount(), 0)
        try attach(result, name: "recording-persistence-restored")
    }

    @MainActor
    private func cancelTranscriptExport() async throws {
        let module = RecordingModule()
        RecordingExportFiles.armCancellation()
        // Await the real native completion/error callback; host scheduling does not determine the export result.
        let result: String? = try await withCheckedThrowingContinuation { continuation in
            module.shareRecordingTranscript("합성 전사 café🙂\n", resolver: { value in
                continuation.resume(returning: value as? String)
            }, rejecter: { code, message, error in
                continuation.resume(throwing: error ?? NSError(domain: code ?? "ExportFailure", code: 1,
                                                               userInfo: [NSLocalizedDescriptionKey: message ?? "Export failed"]))
            })
        }
        XCTAssertEqual(result, "cancelled")
        XCTAssertFalse(RecordingExportFiles.consumeSimulatorCancellation())
    }

    private func operation(_ name: String, parameters: [String: Any] = [:]) async throws -> [String: Any] {
        let result = try await TestOperationBroker.shared.request(name, parameters: parameters)
        XCTAssertEqual(result["platform"] as? String, "ios")
        XCTAssertEqual(result["runtime"] as? String, "Hermes")
        return result
    }

    private func attach(_ result: [String: Any], name: String) throws {
        let receipt: [String: Any] = ["result": result, "processIdentifier": ProcessInfo.processInfo.processIdentifier]
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: receipt), uniformTypeIdentifier: "public.json")
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // MARK: Leaving and locking

    // Leaving the app and locking the phone change neither the shown screen nor a recording (#3983, #3984).
    // The callbacks are delivered by hand to the running app. What iOS draws in the app switcher is not covered.

    /// Runs no microphone. Its clock runs until the recorder is told to stop or pause.
    private final class QuietRecorder: AVAudioRecorder, @unchecked Sendable {
        var commands: [String] = []
        private let started = Date()
        private var frozen: TimeInterval?
        override var currentTime: TimeInterval {
            frozen ?? Date().timeIntervalSince(started)
        }

        override func pause() {
            commands.append("pause")
            frozen = currentTime
        }

        override func stop() {
            commands.append("stop")
            frozen = currentTime
        }
    }

    @MainActor
    func testLeavingAndLockingKeepTheAppScreen() async throws {
        let (scene, delegate) = try appScene()
        let window = try XCTUnwrap(delegate.window)
        let root = try XCTUnwrap(window.rootViewController)
        let view = try XCTUnwrap(root.view)
        let content = window.subviews, presented = root.presentedViewController
        let windows = Set(scene.windows.filter { !$0.isHidden }.map(ObjectIdentifier.init))
        try await leaveLockAndReturn { step in
            XCTAssertTrue(delegate.window === window && window.windowScene === scene, step)
            XCTAssertTrue(window.rootViewController === root && root.view === view && view.window === window, step)
            var shown: UIView? = view
            while let current = shown {
                XCTAssertFalse(current.isHidden, step)
                XCTAssertEqual(current.alpha, 1, step)
                shown = current.superview
            }
            XCTAssertEqual(window.subviews, content, "\(step): nothing lies over the app screen")
            XCTAssertTrue(root.presentedViewController === presented, step)
            XCTAssertEqual(Set(scene.windows.filter { !$0.isHidden }.map(ObjectIdentifier.init)), windows, step)
        }
    }

    @MainActor
    func testLeavingAndLockingKeepARunningAndAPausedRecording() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let url = directory.appendingPathComponent("quiet.caf")
        let recorder = try QuietRecorder(url: url, settings: [
            AVFormatIDKey: Int(kAudioFormatLinearPCM), AVSampleRateKey: 8000, AVNumberOfChannelsKey: 1,
        ])
        let module = RecordingModule(), events = RCTCallableJSModules()
        events.setBridgelessJSModuleMethodInvoker { _, _, _, done in done?() }
        module.callableJSModules = events
        module.addListener("RecordingStateChanged")
        let queue = module.workQueue
        let token = try queue.sync {
            let token = try module.reserveCaptureAudio()
            module.consentAcknowledged = true
            module.recorder = recorder
            module.beginSession(identifier: "take", url: url)
            return token
        }
        defer {
            queue.sync {
                module.stopTimer()
                module.recorder = nil
                module.releaseCaptureAudio()
            }
        }
        func assertSameTake(_ status: RecordingModule.Status, _ commands: [String], _ step: String) -> Int {
            queue.sync {
                XCTAssertEqual(module.status, status, step)
                XCTAssertEqual(recorder.commands, commands, step)
                XCTAssertTrue(module.recorder === recorder && module.captureAudioToken == token, step)
                XCTAssertTrue(module.recordingID == "take" && module.recordingURL == url && module.consentAcknowledged, step)
                return module.lastDurationMs
            }
        }
        var elapsed = assertSameTake(.recording, [], "start")
        try await leaveLockAndReturn { step in
            let now = assertSameTake(.recording, [], step)
            XCTAssertGreaterThan(now, elapsed, "\(step): the elapsed time goes on")
            elapsed = now
        }

        let paused = expectation(description: "The recording is paused")
        module.pauseRecording { _ in paused.fulfill() } rejecter: { code, _, _ in XCTFail(code ?? "pause") }
        await fulfillment(of: [paused], timeout: 5)
        let kept = queue.sync { module.currentDurationMs() }
        try await leaveLockAndReturn { step in
            _ = assertSameTake(.paused, ["pause"], step)
            XCTAssertEqual(queue.sync { module.currentDurationMs() }, kept, step)
        }
        withExtendedLifetime(events) {}
    }

    @MainActor
    private func appScene() throws -> (UIWindowScene, SceneDelegate) {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = try XCTUnwrap(scenes.first { $0.delegate is SceneDelegate })
        return try (scene, XCTUnwrap(scene.delegate as? SceneDelegate))
    }

    /// Delivers what UIKit sends when a person leaves the app, locks the phone, unlocks it and comes back.
    @MainActor
    private func leaveLockAndReturn(check: @MainActor (String) -> Void) async throws {
        let app = UIApplication.shared, center = NotificationCenter.default
        let (scene, delegate) = try appScene()
        let appDelegate = try XCTUnwrap(app.delegate as? AppDelegate)
        let steps: [(String, () -> Void)] = [
            ("leaving", {
                delegate.sceneWillResignActive(scene)
                center.post(name: UIScene.willDeactivateNotification, object: scene)
                center.post(name: UIApplication.willResignActiveNotification, object: app)
            }),
            ("background", {
                delegate.sceneDidEnterBackground(scene)
                center.post(name: UIScene.didEnterBackgroundNotification, object: scene)
                center.post(name: UIApplication.didEnterBackgroundNotification, object: app)
            }),
            ("lock", {
                appDelegate.applicationProtectedDataWillBecomeUnavailable(app)
                center.post(name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: app)
            }),
            ("return", {
                appDelegate.applicationProtectedDataDidBecomeAvailable(app)
                center.post(name: UIApplication.protectedDataDidBecomeAvailableNotification, object: app)
                center.post(name: UIScene.willEnterForegroundNotification, object: scene)
                center.post(name: UIApplication.willEnterForegroundNotification, object: app)
                delegate.sceneDidBecomeActive(scene)
                center.post(name: UIScene.didActivateNotification, object: scene)
                center.post(name: UIApplication.didBecomeActiveNotification, object: app)
            }),
        ]
        for (name, deliver) in steps {
            deliver()
            // Late work of the app and the recording timer run before the check.
            try await Task.sleep(nanoseconds: 400_000_000)
            check(name)
        }
    }
}
