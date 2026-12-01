import XCTest

/// Exercises the production recording route while UIKit changes the Duo window size.
final class RecordingDuoUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testRecordingCaptureAndConsentSurviveLiveWindowReflow() throws {
        let app = XCUIApplication()
        let originalOrientation = XCUIDevice.shared.orientation
        let startingOrientation: UIDeviceOrientation = .portrait
        let changedOrientation: UIDeviceOrientation = .landscapeLeft
        defer {
            XCUIDevice.shared.orientation = originalOrientation
            UITestConditions.terminateStandaloneApp(app)
        }
        // Start in a known orientation so every run observes two distinct window sizes.
        XCUIDevice.shared.orientation = startingOrientation
        app.launch()

        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        try RecordingCaptureUITestConditions.open(fromRecords: app)

        let consent = UITestConditions.element(app, "recording-consent")
        let consentStatus = UITestConditions.element(app, "recording-consent-status")
        let microphone = UITestConditions.element(app, "recording-microphone-control")
        let status = UITestConditions.element(app, "recording-status")
        let duration = UITestConditions.element(app, "recording-duration")
        XCTAssertTrue(UITestConditions.exists(consent))
        XCTAssertFalse(microphone.isEnabled, "Recording requires explicit consent")
        consent.tap()
        XCTAssertEqual(UITestConditions.text(consentStatus), "동의 확인됨")

        // No probe arguments are supplied, so the original screen action reaches the microphone service.
        microphone.tap()
        waitForPermissionOrRecording(app, status: status)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let permission = springboard.alerts.firstMatch
        if permission.exists {
            let allow = permission.buttons.matching(
                NSPredicate(format: "label IN %@", ["Allow", "허용", "OK", "확인"]),
            ).firstMatch
            XCTAssertTrue(allow.exists, permission.debugDescription)
            allow.tap()
        }
        UITestConditions.value(status, equals: "녹음 중")
        XCTAssertFalse(consent.isEnabled)

        let before = app.windows.firstMatch.frame.width
        let elapsedBefore = UITestConditions.text(duration)
        let session = UITestConditions.element(app, "recording-session-panel")
        let guidance = UITestConditions.element(app, "recording-guidance-panel")
        let sessionFrame = session.frame
        let guidanceFrame = guidance.frame
        XCUIDevice.shared.orientation = changedOrientation
        waitForRecordingReflow(
            app,
            status: status,
            duration: duration,
            session: session,
            guidance: guidance,
            widthDifferentFrom: before,
            durationDifferentFrom: elapsedBefore,
            sessionFrameDifferentFrom: sessionFrame,
            guidanceFrameDifferentFrom: guidanceFrame,
        )
        XCTAssertEqual(UITestConditions.text(consentStatus), "동의 확인됨")
        XCTAssertFalse(consent.isEnabled)

        let changedWidth = app.windows.firstMatch.frame.width
        let changedDuration = UITestConditions.text(duration)
        let changedSessionFrame = session.frame
        let changedGuidanceFrame = guidance.frame
        XCUIDevice.shared.orientation = startingOrientation
        waitForRecordingReflow(
            app,
            status: status,
            duration: duration,
            session: session,
            guidance: guidance,
            widthDifferentFrom: changedWidth,
            durationDifferentFrom: changedDuration,
            sessionFrameDifferentFrom: changedSessionFrame,
            guidanceFrameDifferentFrom: changedGuidanceFrame,
        )
        XCTAssertEqual(UITestConditions.text(consentStatus), "동의 확인됨")
        XCTAssertFalse(consent.isEnabled)

        microphone.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "recording-result")))
    }

    /// Exercises the saved-source route with real keyboard input while native window geometry changes.
    @MainActor
    func testRecordingReviewRetainsTranscriptDraftAndSelectionAcrossWindowReflow() throws {
        let fixture = "test-persistence-" + UUID().uuidString.lowercased()
        let app = XCUIApplication()
        let originalOrientation = XCUIDevice.shared.orientation
        defer {
            cleanReviewFixture(app)
            XCUIDevice.shared.orientation = originalOrientation
        }
        XCUIDevice.shared.orientation = .portrait
        let rotationSession = UUID().uuidString
        launchReviewFixture(app, fixture: fixture, rotationSession: rotationSession)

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
        try RecordingFixtureUITestConditions.verifyTranscriptAfterReopen(app, fixture: fixture, text: transcriptText, expected: "합성약 5 mg을 논의했어요. 다음 주 기록을 확인해요.")

        // Resolve the existing candidate before reopening and saving a transcript correction.
        NavigationPageActionUITestConditions.tap(app, id: "encounter-deny", label: "모두 거절")
        let status = UITestConditions.element(app, "encounter-status")
        let denied = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", "후보를 거절했어요"), object: status)
        XCTAssertEqual(UITestConditions.wait(for: [denied]), .completed)
        guard FormUITestConditions.reveal(edit, in: app, scrollID: "navigation-route-scroll") != nil else { return }
        edit.tap()
        let correction = "수정한 합성 전사"
        guard FormUITestConditions.replace(input, with: correction, in: app, scrollID: "navigation-route-scroll", useNativeSelectAllMenu: true) else { return }
        let save = UITestConditions.element(app, "transcript-save-0")
        guard FormUITestConditions.reveal(save, in: app, scrollID: "navigation-route-scroll", avoiding: input, editorGesturePanel: primary) != nil else { return }
        save.tap()
        try RecordingFixtureUITestConditions.verifyTranscriptAfterReopen(app, fixture: fixture, text: transcriptText, expected: correction)
    }

    @MainActor
    private func launchReviewFixture(_ app: XCUIApplication, fixture: String, rotationSession: String) {
        // Seed an owned local review so this geometry case never requests a remote model or approval.
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech",
            "-OROT_TRANSCRIPTION_PROBE_MODE", "encounter-review",
            "-OROT_REVIEW_FIXTURE", fixture,
            "-OROT_REVIEW_MODE", "seed",
            "-OROT_TEST_UI_GEOMETRY", "YES",
            "-OROT_TEST_ROTATION_GEOMETRY_SESSION", rotationSession,
            "-OROT_TEST_REVIEW_REFLOW", "YES",
        ]
        app.launch()
        UITestConditions.value(UITestConditions.element(app, "encounter-probe-ready"), equals: "ready")
        RecordingFixtureUITestConditions.setReviewTools(app, open: false)
        let row = app.buttons.matching(identifier: "recording-details-\(fixture):ui-review").firstMatch
        FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(row.isHittable)
        let listedTitle = row.label.components(separatedBy: ", ").first ?? ""
        XCTAssertEqual(listedTitle, "합성 저장 녹음 제목")
        row.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "encounter-review-panel")))
        XCTAssertEqual(UITestConditions.text(UITestConditions.element(app, "recording-detail-title")), listedTitle)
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

    @MainActor
    private func waitForPermissionOrRecording(_ app: XCUIApplication, status: XCUIElement) {
        let alert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            alert.exists || UITestConditions.text(status) == "녹음 중"
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready]), .completed, app.debugDescription)
    }

    @MainActor
    private func waitForRecordingReflow(
        _ app: XCUIApplication,
        status: XCUIElement,
        duration: XCUIElement,
        session: XCUIElement,
        guidance: XCUIElement,
        widthDifferentFrom previousWidth: CGFloat,
        durationDifferentFrom previousDuration: String,
        sessionFrameDifferentFrom previousSessionFrame: CGRect,
        guidanceFrameDifferentFrom previousGuidanceFrame: CGRect,
    ) {
        // Wait for actual UIKit and panel geometry while the microphone duration continues advancing.
        let window = app.windows.firstMatch
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard window.exists, session.exists, guidance.exists else { return false }
            let sessionFrame = session.frame
            let guidanceFrame = guidance.frame
            return abs(window.frame.width - previousWidth) > 0.5 &&
                UITestConditions.text(status) == "녹음 중" &&
                UITestConditions.text(duration) != previousDuration &&
                sessionFrame != previousSessionFrame &&
                guidanceFrame != previousGuidanceFrame &&
                !sessionFrame.intersects(guidanceFrame)
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready]), .completed, app.debugDescription)
    }
}
