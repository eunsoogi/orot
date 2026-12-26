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
        try RecordingFixtureUITestConditions.verifyTranscriptEditorExterior()
        let fixture = "test-persistence-" + UUID().uuidString.lowercased()
        let app = XCUIApplication()
        let originalOrientation = XCUIDevice.shared.orientation
        addTeardownBlock { @MainActor in
            defer { XCUIDevice.shared.orientation = originalOrientation }
            self.cleanReviewFixture(app, fixture: fixture)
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

        guard RecordingFixtureUITestConditions.startSavedAnalysis(app) else { return }
        let selection = UITestConditions.element(app, "encounter-select-candidate-0")
        FormUITestConditions.reveal(selection, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(selection.isSelected)
        selection.tap()
        XCTAssertFalse(selection.isSelected)

        let edit = UITestConditions.element(app, "transcript-edit-0")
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
        // Finish the original draft before checking the production sidebar export route.
        let cancel = UITestConditions.element(app, "transcript-cancel-0")
        FormUITestConditions.reveal(cancel, in: app, scrollID: "navigation-route-scroll", avoiding: input, editorGesturePanel: primary)
        cancel.tap()
        try RecordingFixtureUITestConditions.verifySavedTranscriptExport(app, testCase: self)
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
            "-OROT_TEST_REVIEW_EXPORT", "YES",
            "-OROT_TEST_EXPORT_OBSERVATION", "YES",
            "-OROT_TEST_NAVIGATION_FOCUS_OBSERVATION", "YES",
            "-OROT_TEST_DUO_RAIL_MOUNT_OBSERVATION", "YES",
        ]
        app.launch()
        FixtureSetupUITestConditions.waitForReview(app)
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
    private func cleanReviewFixture(_ app: XCUIApplication, fixture: String) {
        // A failed share can still cover the original app. Restore this UUID into a fresh process without seeding.
        app.terminate()
        defer { app.terminate() }
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = ["-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "encounter-review", "-OROT_REVIEW_FIXTURE", fixture, "-OROT_REVIEW_MODE", "restore"]
        app.launch()
        let cleanup = UITestConditions.element(app, "encounter-probe-cleanup")
        let setup = UITestConditions.element(app, "encounter-probe-ready")
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            setup.exists && (UITestConditions.text(setup) == "ready" || UITestConditions.text(setup).hasPrefix("failed"))
                && cleanup.exists && cleanup.isEnabled && cleanup.isHittable
        }, object: nil)
        guard XCTWaiter.wait(for: [ready], timeout: 8) == .completed else {
            return XCTFail("Owned recording review cleanup button did not become hittable after relaunch")
        }
        cleanup.tap()
        let report = UITestConditions.element(app, "encounter-probe-report")
        let finished = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            report.exists && ["cleaned", "cleanup-failed"].contains(UITestConditions.text(report))
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [finished], timeout: 8), .completed, "Owned recording review cleanup did not return a result")
        XCTAssertEqual(UITestConditions.text(report), "cleaned")
    }

    @MainActor
    private func waitForPermissionOrRecording(_ app: XCUIApplication, status: XCUIElement) {
        let alert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            alert.exists || UITestConditions.text(status) == "녹음 중"
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [alert, status]), .completed, app.debugDescription)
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
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [window, session, guidance, status, duration]), .completed, app.debugDescription)
    }
}
