import XCTest

/// Covers an actual app background transition with disposable audio, separately from audio-session interruptions.
@MainActor
final class RecordingBackgroundRecoveryUITests: OrotFailFastTestCase {
    func testSavedAudioReopensAfterBackgroundAndRelaunch() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        RecordingFixtureUITestConditions.launch(app, playback: "seed")
        defer { app.terminate() }
        let row = try RecordingFixtureUITestConditions.select(app, testCase: self)
        let identifier = row.identifier
        row.tap()
        let play = RecordingFixtureUITestConditions.reveal(app, "recording-playback-button")
        XCTAssertTrue(play.isHittable)
        play.tap()
        try waitForPlayback(app, phase: "requested")

        // Home exercises UIKit lifecycle; it does not manufacture an audio interruption notification.
        XCUIDevice.shared.press(.home)
        let background = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [background]), .completed)
        app.terminate()
        RecordingFixtureUITestConditions.launch(app, playback: "resume")
        let restored = app.buttons.matching(identifier: identifier).firstMatch
        FormUITestConditions.reveal(restored, in: app, scrollID: "recording-review-scroll")
        XCTAssertTrue(restored.exists && restored.isHittable)
        restored.tap()
        let restoredPlay = RecordingFixtureUITestConditions.reveal(app, "recording-playback-button")
        XCTAssertTrue(restoredPlay.isHittable)
        restoredPlay.tap()
        try waitForPlayback(app, phase: "completed")
    }

    private func waitForPlayback(_ app: XCUIApplication, phase: String) throws {
        let target = UITestConditions.element(app, "recording-playback-observation")
        var receipt: [String: Any] = [:]
        let observed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let snapshot = try? target.snapshot(),
                  let data = snapshot.label.data(using: .utf8),
                  let value = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            else { return false }
            receipt = value
            if value["phase"] as? String == "failed" {
                return true
            }
            if phase == "requested" {
                return value["phase"] as? String == phase && (value["maximumPositionMs"] as? Double ?? 0) >= 1000
            }
            return value["phase"] as? String == phase
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [observed]), .completed)
        XCTAssertEqual(receipt["phase"] as? String, phase)
        XCTAssertEqual(receipt["nativePlaying"] as? Bool, true)
        if phase == "completed" {
            let range = try XCTUnwrap(receipt["range"] as? [String: Any])
            XCTAssertEqual(range["completion"] as? String, "completed")
            XCTAssertGreaterThan(range["actualEndMs"] as? Int ?? 0, 0)
            XCTAssertEqual(range["actualEndMs"] as? Int, range["endMs"] as? Int)
        }
    }
}

extension RecordingBackgroundRecoveryUITests {
    /// Exercises the saved-source route with real keyboard input while native window geometry changes.
    @MainActor
    func testCancelAndSaveReopenExactRecordingAfterWindowReflow() throws {
        continueAfterFailure = false
        let fixture = "test-persistence-" + UUID().uuidString.lowercased()
        let app = XCUIApplication()
        let originalOrientation = XCUIDevice.shared.orientation
        defer {
            cleanReviewFixture(app)
            XCUIDevice.shared.orientation = originalOrientation
        }
        XCUIDevice.shared.orientation = .portrait
        let rotationSession = UUID().uuidString
        RecordingFixtureUITestConditions.launchReviewFixture(app, fixture: fixture, rotationSession: rotationSession)

        let primary = UITestConditions.element(app, "recording-review-layout-primary")
        let secondary = UITestConditions.element(app, "recording-review-layout-secondary")
        let transcript = UITestConditions.element(app, "transcript-panel")
        let review = UITestConditions.element(app, "encounter-review-panel")
        for panel in [primary, secondary, transcript, review, UITestConditions.element(app, "recording-playback-controls")] {
            guard panel.waitForExistence(timeout: 8) else { return XCTFail("Missing saved detail panel: \(panel)") }
        }

        guard RecordingFixtureUITestConditions.openSavedTranscript(app) else { return }

        // Selection is restored from the saved fixture before the reflow begins.
        let selection = UITestConditions.element(app, "encounter-select-candidate-0")
        FormUITestConditions.reveal(selection, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(selection.isSelected)
        selection.tap()
        XCTAssertFalse(selection.isSelected)

        let edit = UITestConditions.element(app, "transcript-edit-0")
        let transcriptText = UITestConditions.element(app, "transcript-text-0")
        FormUITestConditions.reveal(edit, in: app, scrollID: "navigation-route-scroll")
        edit.tap()
        let input = FormUITestConditions.multilineInput(app, identifier: "transcript-input-0")
        let draft = "Duo reflow draft"
        guard FormUITestConditions.replace(input, with: draft, in: app, scrollID: "navigation-route-scroll", useNativeSelectAllMenu: true) else { return }
        XCTAssertTrue(app.keyboards.firstMatch.waitForAppearance())

        guard let portrait = RecordingFixtureUITestConditions.reviewLayout(app) else { return XCTFail("No unique saved recording layout before rotation") }
        let landscape = try NavigationRotationUITestConditions.rotateRecordingScene(app, session: rotationSession, landscape: true, initialAX: portrait.window, testCase: self) {
            RecordingFixtureUITestConditions.reviewReflow(app, from: portrait, landscape: true, testCase: self)
        }
        UITestConditions.value(input, equals: draft)
        XCTAssertFalse(selection.isSelected)

        _ = try NavigationRotationUITestConditions.rotateRecordingScene(app, session: rotationSession, landscape: false, initialAX: landscape.window, testCase: self) {
            RecordingFixtureUITestConditions.reviewReflow(app, from: landscape, landscape: false, testCase: self)
        }
        UITestConditions.value(input, equals: draft)
        XCTAssertFalse(selection.isSelected)

        // Keep the editor drag inside the scrollable content, clear of the Duo action rail.
        let cancel = UITestConditions.element(app, "transcript-cancel-0")
        guard FormUITestConditions.reveal(cancel, in: app, scrollID: "navigation-route-scroll", avoiding: input, editorGesturePanel: primary) != nil else { return }
        cancel.tap()
        XCTAssertFalse(input.exists, "Cancel must dismiss the transcript editor")
        // Cancel settles the transcript only; the separately edited review still owns the leave guard.
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        let leavePrompt = app.alerts["저장하지 않은 내용이 있어요"]
        guard leavePrompt.waitForExistence(timeout: 8) else {
            return XCTFail("The unresolved encounter review must still protect the saved detail")
        }
        leavePrompt.buttons["계속 편집"].tap()
        XCTAssertTrue(UITestConditions.exists(review))

        // Use the actual review decision before attempting an unguarded transcript reopen.
        try NavigationPageActionUITestConditions.tap(app, id: "encounter-deny", label: "모두 거절", lookupDiagnostics: self)
        let status = UITestConditions.element(app, "encounter-status")
        let denied = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", "후보를 거절했어요"), object: status)
        XCTAssertEqual(UITestConditions.wait(for: [denied]), .completed)
        try RecordingFixtureUITestConditions.verifyTranscriptAfterReopen(app, fixture: fixture, text: transcriptText, expected: "합성약 5 mg을 논의했어요. 다음 주 기록을 확인해요.", stage: "after-cancel", testCase: self)
        guard FormUITestConditions.reveal(edit, in: app, scrollID: "navigation-route-scroll") != nil else { return }
        edit.tap()
        let correction = "수정한 합성 전사"
        guard FormUITestConditions.replace(input, with: correction, in: app, scrollID: "navigation-route-scroll", useNativeSelectAllMenu: true) else { return }
        let save = UITestConditions.element(app, "transcript-save-0")
        guard FormUITestConditions.reveal(save, in: app, scrollID: "navigation-route-scroll", avoiding: input, editorGesturePanel: primary) != nil else { return }
        save.tap()
        try RecordingFixtureUITestConditions.verifyTranscriptAfterReopen(app, fixture: fixture, text: transcriptText, expected: correction, stage: "after-save", testCase: self)
    }

    @MainActor
    private func cleanReviewFixture(_ app: XCUIApplication) {
        XCUIDevice.shared.orientation = .portrait
        let cancel = UITestConditions.element(app, "transcript-cancel-0")
        if cancel.exists {
            FormUITestConditions.reveal(cancel, in: app, scrollID: "navigation-route-scroll")
            cancel.tap()
        }
        RecordingFixtureUITestConditions.setReviewTools(app, open: true)
        let cleanup = UITestConditions.element(app, "encounter-probe-cleanup")
        XCTAssertTrue(UITestConditions.exists(cleanup))
        XCTAssertTrue(cleanup.isHittable)
        cleanup.tap()
        UITestConditions.value(UITestConditions.element(app, "encounter-probe-report"), equals: "cleaned")
        app.terminate()
    }
}

private extension RecordingFixtureUITestConditions {
    static func launchReviewFixture(_ app: XCUIApplication, fixture: String, rotationSession: String) {
        // Seed an owned local review so this geometry case never requests a remote model or approval.
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech",
            "-OROT_TRANSCRIPTION_PROBE_MODE", "encounter-review",
            "-OROT_REVIEW_FIXTURE", fixture,
            "-OROT_REVIEW_MODE", "seed",
            "-OROT_TEST_UI_GEOMETRY", "YES",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-OROT_TEST_DUO_RAIL_MOUNT_OBSERVATION", "YES",
            "-OROT_TEST_ROTATION_GEOMETRY_SESSION", rotationSession,
            "-OROT_TEST_REVIEW_REFLOW", "YES",
        ]
        app.launch()
        UITestConditions.value(UITestConditions.element(app, "encounter-probe-ready"), equals: "ready")
        setReviewTools(app, open: false)
        let row = app.buttons.matching(identifier: "recording-details-\(fixture):ui-review").firstMatch
        FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(row.isHittable)
        let listedTitle = row.label.components(separatedBy: ", ").first ?? ""
        XCTAssertEqual(listedTitle, "합성 저장 녹음 제목")
        row.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "encounter-review-panel")))
        XCTAssertEqual(UITestConditions.text(UITestConditions.element(app, "recording-detail-title")), listedTitle)
    }

    /// A fresh detail route must read the same saved source without relaunching the seeding fixture.
    static func verifyTranscriptAfterReopen(_ app: XCUIApplication, fixture: String, text: XCUIElement, expected: String, stage: String, testCase: XCTestCase) throws {
        UITestConditions.value(text, equals: expected)
        let back = UITestConditions.element(app, "navigation-back")
        let existsWithinTimeout = back.waitForExistence(timeout: 8)
        guard existsWithinTimeout, back.isHittable else {
            // Pair the first post-edit sample with the terminal sample, since keyboard dismissal is asynchronous.
            let outcome = existsWithinTimeout ? "present-not-hittable" : "absent-after-wait"
            _ = NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: "saved-detail-back-\(stage)-\(outcome)")
            return XCTFail("Saved detail Back action is not hittable: \(outcome)")
        }
        back.tap()
        let row = app.buttons.matching(identifier: "recording-details-\(fixture):ui-review").firstMatch
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(row.isEnabled && row.isHittable)
        row.tap()
        guard openSavedTranscript(app) else { return }
        _ = try XCTUnwrap(FormUITestConditions.reveal(text, in: app, scrollID: "navigation-route-scroll"))
        UITestConditions.value(text, equals: expected)
    }

    /// The encounter fixture starts with an actual native tool modal.
}
