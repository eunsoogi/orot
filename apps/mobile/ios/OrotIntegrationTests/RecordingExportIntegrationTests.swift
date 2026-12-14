import Foundation
@testable import Orot
import UIKit
import XCTest

final class RecordingExportIntegrationTests: OrotFailFastTestCase {
    func testUtf8TranscriptCopyIsExcludedFromBackupAndRemovedAfterExport() throws {
        let text = "합성 전사 café🙂\n"
        let operation = try RecordingExportFiles.transcriptFile(text: text)
        addTeardownBlock { try RecordingExportFiles.finish(operation.directory) }
        XCTAssertEqual(try Data(contentsOf: operation.file), Data(text.utf8))
        XCTAssertEqual(try operation.file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertThrowsError(try RecordingExportFiles.transcriptFile(text: text)) { error in
            guard case RecordingExportFailure.busy = error else { return XCTFail("Unexpected export slot error: \(error)") }
        }
        try RecordingExportFiles.finish(operation.directory)
        XCTAssertFalse(FileManager.default.fileExists(atPath: operation.directory.path))
        XCTAssertEqual(RecordingExportFiles.residueCount(), 0)
        XCTAssertThrowsError(try RecordingExportFiles.transcriptFile(text: " \n"))
    }

    func testAudioCopyPreservesSourceBytesAndSyntheticAuthorizationGuardrails() throws {
        let fixture = try SpeechFixture.item("medication-name", bundle: Bundle(for: Self.self))
        let source = try RecordingFileSecurity.installSyntheticTranscriptionFixture(base64: fixture.audio.base64)
        let identifier = try XCTUnwrap(source["id"] as? String)
        addTeardownBlock { try RecordingFileSecurity.removeSyntheticTranscriptionFixture(id: identifier) }
        let report = try RecordingFileSecurity.simulatorExportAuthorizationReport(id: identifier)
        for field in ["registeredFixtureAllowed", "missingIDRejected", "unregisteredFileUsesStrictPath", "discardedRegistrationUsesStrictPath", "backupExclusionStillRequired"] {
            XCTAssertEqual(report[field], true, field)
        }
        XCTAssertTrue(RecordingExportFiles.temporaryBackupExclusionIsMandatory())
        let original = try XCTUnwrap(Data(base64Encoded: fixture.audio.base64))
        let operation = try RecordingExportFiles.audioCopy(recordingID: identifier)
        addTeardownBlock { try RecordingExportFiles.finish(operation.directory) }
        XCTAssertEqual(try Data(contentsOf: operation.file), original)
        XCTAssertEqual(try operation.file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        try RecordingExportFiles.finish(operation.directory)
        XCTAssertFalse(FileManager.default.fileExists(atPath: operation.directory.path))
        XCTAssertEqual(RecordingExportFiles.residueCount(), 0)
        XCTAssertTrue(try RecordingFileSecurity.isSyntheticTranscriptionFixtureUnchanged(id: identifier))
        // This one-shot Simulator hook is separate from the UI test's actual UIKit outside-tap cancellation.
        RecordingExportFiles.armCancellation()
        XCTAssertTrue(RecordingExportFiles.consumeSimulatorCancellation())
        XCTAssertFalse(RecordingExportFiles.consumeSimulatorCancellation())
        try addExportObservation(report, name: "recording-export-authorization")
    }

    @MainActor
    func testAutomaticPhoneTranscriptShareKeepsItsWindowAndFileUntilDismissal() throws {
        let operation = try RecordingExportFiles.transcriptFile(text: "synthetic share region")
        addTeardownBlock { try RecordingExportFiles.finish(operation.directory) }
        let originalWindow = try foregroundKeyWindow()
        let window = try UIWindow(windowScene: XCTUnwrap(originalWindow.windowScene))
        window.frame = originalWindow.frame
        let root = UIViewController()
        window.rootViewController = root
        window.makeKeyAndVisible()
        defer {
            window.isHidden = true
            originalWindow.makeKeyAndVisible()
        }

        let anchor = try XCTUnwrap(WindowPresentationAnchor.resolve())
        let presentation = ActivityPresentation(items: [operation.file])
        let activity = presentation.controller
        // The policy records automatic creation intent; it does not infer modality from UIKit's getter.
        XCTAssertEqual(presentation.requestedStyle, .automatic)
        XCTAssertTrue(presentation.usesSystemManagedPhonePolicy(in: window))
        XCTAssertFalse(presentation.usesSystemManagedPhonePolicy(sourceIdiom: .pad, activityIdiom: .phone))
        XCTAssertFalse(presentation.usesSystemManagedPhonePolicy(sourceIdiom: .phone, activityIdiom: .pad))
        let explicit = ActivityPresentation(items: [operation.file], requestedStyle: .popover)
        XCTAssertFalse(explicit.usesSystemManagedPhonePolicy(sourceIdiom: .phone, activityIdiom: .phone))
        // Reverse teardown order preserves the live file until even a failed presentation has been dismissed.
        addTeardownBlock { @MainActor in
            if activity.presentingViewController != nil || activity.viewIfLoaded?.window != nil {
                await withCheckedContinuation { continuation in
                    activity.dismiss(animated: false) { continuation.resume() }
                }
            }
        }
        XCTAssertNil(anchor.apply(to: presentation))
        XCTAssertTrue(anchor.isCurrent)
        XCTAssertTrue(FileManager.default.fileExists(atPath: operation.file.path))
        let presented = expectation(description: "The automatic phone activity belongs to its initiating window")
        anchor.present(presentation, animated: false) { confirmed in
            XCTAssertTrue(confirmed)
            presented.fulfill()
        }
        wait(for: [presented], timeout: 5)
        XCTAssertTrue(anchor.presentationRelationshipMatches(activity))
        XCTAssertTrue(anchor.presentedControllerSharesWindow(activity))
        XCTAssertEqual(try String(contentsOf: operation.file, encoding: .utf8), "synthetic share region")

        let dismissed = expectation(description: "The activity closes before its protected copy is removed")
        activity.dismiss(animated: false) { dismissed.fulfill() }
        wait(for: [dismissed], timeout: 5)
        XCTAssertNil(activity.presentingViewController)
        XCTAssertNil(activity.viewIfLoaded?.window)
        XCTAssertTrue(FileManager.default.fileExists(atPath: operation.file.path))
        try RecordingExportFiles.finish(operation.directory)
        XCTAssertFalse(FileManager.default.fileExists(atPath: operation.file.path))
        XCTAssertEqual(RecordingExportFiles.residueCount(), 0)
        root.view.removeFromSuperview()
        XCTAssertFalse(anchor.isCurrent)
        XCTAssertEqual(anchor.apply(to: presentation), false)
        var accepted: Bool?
        anchor.present(presentation, animated: false) { accepted = $0 }
        XCTAssertEqual(accepted, false)
    }

    @MainActor
    func testDetachedSourceActivityKeepsExportUntilDismissal() throws {
        let originalWindow = try foregroundKeyWindow()
        // Separate owned windows prove source detachment with both eligible and deliberately ineligible completion.
        for invalidatesWindowVisibility in [false, true] {
            try assertDetachedSourceExport(originalWindow: originalWindow, invalidatesWindowVisibility: invalidatesWindowVisibility)
        }

        let unavailableOperation = try RecordingExportFiles.transcriptFile(text: "unavailable share")
        addTeardownBlock { try RecordingExportFiles.finish(unavailableOperation.directory) }
        var unavailableCleanupCount = 0
        var failureRejections = 0
        let unavailableLifecycle = RecordingExportPresentationLifecycle {
            unavailableCleanupCount += 1
            do {
                try RecordingExportFiles.finish(unavailableOperation.directory)
                return true
            } catch {
                XCTFail("Unexpected unavailable-export cleanup error: \(error)")
                return false
            }
        }
        let unavailableController = UIViewController()
        let unavailableDisposition = unavailableLifecycle.completePresentation(
            didPresent: false,
            controllerIsLive: unavailableController.presentingViewController != nil || unavailableController.viewIfLoaded?.window != nil,
            rejectUnavailable: { failureRejections += 1 },
        )
        XCTAssertEqual(unavailableDisposition, .unavailable)
        XCTAssertEqual(unavailableCleanupCount, 1)
        XCTAssertEqual(failureRejections, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: unavailableOperation.file.path))
    }

    @MainActor
    func testMealExportCopiesCurrentCaptureJPEGAndRetiredQueueDiscardsIt() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let store = MealPhotoFileStore(rootDirectory: root)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        let id = UUID().uuidString.lowercased()
        let image = UIGraphicsImageRenderer(size: CGSize(width: 320, height: 240)).image { ctx in
            UIColor(white: 0.92, alpha: 1).setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 320, height: 240))
        }
        let original = try XCTUnwrap(image.jpegData(compressionQuality: 0.85))
        try store.store(display: original, thumbnail: original, id: id)
        let legacy = try store.fileURL(id, .legacyStamp)
        try original.write(to: legacy)
        let currentText = "09:05\n2026년 12월 14일"
        let currentKey = "synthetic-v2-key"
        guard case let .ready(variant) = store.ensureStamped(id, text: currentText, key: currentKey)
        else { return XCTFail("The clean synthetic photo must admit the new stamped variant.") }
        XCTAssertEqual(variant.lastPathComponent, id + ".capture-v2.jpg")
        XCTAssertFalse(FileManager.default.fileExists(atPath: legacy.path))
        XCTAssertNil(try store.freshStampedFileURL(id, key: "synthetic-v1-key"))
        XCTAssertEqual(store.ensureStamped(id, text: currentText, key: currentKey), .ready(variant))
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(id, .display)), original)
        let request = MealPhotoExportFiles.beginRequest()
        let staged = try MealPhotoExportFiles.copy([(variant, "orot-meal-20261214-0905-1.jpg")], request: request)
        let file = try XCTUnwrap(staged.files.first)
        XCTAssertEqual(try Data(contentsOf: file), try Data(contentsOf: variant))
        XCTAssertNotEqual(try Data(contentsOf: file), original)
        let rejection = expectation(description: "Retired export denies before UIKit activity creation")
        var cleaned = 0
        var presentation = ProtectedExportShareRequest(
            files: staged.files,
            errorPrefix: "MEAL_PHOTO_EXPORT",
            anchorIdentifier: nil,
            simulateCancellationAfterPresentation: false,
            cleanup: {
                cleaned += 1
                try? MealPhotoExportFiles.finish(staged.directory)
                return true
            },
        )
        presentation.ownedAnchor = {
            XCTAssertFalse(MealPhotoExportFiles.isCurrent(request))
            return nil
        }
        ProtectedExportShare.present(presentation, resolve: { _ in
            XCTFail("A retired export must never complete a UIKit share.")
        }, reject: { code, _, _ in
            XCTAssertEqual(code, "MEAL_PHOTO_EXPORT_UNAVAILABLE")
            rejection.fulfill()
        })
        MealPhotoExportFiles.cancel()
        _ = MealPhotoExportFiles.beginRequest() // A successor must not revive the queued old request.
        await fulfillment(of: [rejection], timeout: 2)
        XCTAssertEqual(cleaned, 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: staged.directory.path))
        XCTAssertFalse(MealPhotoExportFiles.isCurrent(request))
    }

    @MainActor
    private func foregroundKeyWindow() throws -> UIWindow {
        let windows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }
            .flatMap(\.windows)
            .filter { $0.isKeyWindow && !$0.isHidden && $0.alpha > 0 }
        XCTAssertEqual(windows.count, 1)
        return try XCTUnwrap(windows.first)
    }

    private func addExportObservation(_ observation: Any, name: String) throws {
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: observation), uniformTypeIdentifier: "public.json")
        attachment.name = name
        attachment.lifetime = .keepAlways // Preserve diagnostics when the unchanged app assertion fails.
        add(attachment)
    }
}
