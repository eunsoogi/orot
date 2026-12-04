import XCTest

/// Inspects the production library with disposable audio and synthetic transcript output, separately from authentic recognition.
final class RecordingLibraryUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testRecordingConsentAndSeparateLibraryAcrossAppearanceChanges() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "ai-feature-visit-questions", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"] + AppearanceUITestConditions.observationArguments
        app.launch()
        var appearance: AppearanceUITestConditions.Snapshot?
        defer {
            restoreAppearance(appearance, app: app)
            app.terminate()
        }
        _ = try AppearanceUITestConditions.select(false, returningTo: app, testCase: self, captureOriginal: { appearance = $0 })
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        try RecordingCaptureUITestConditions.open(fromRecords: app)
        let consent = UITestConditions.element(app, "recording-consent")
        XCTAssertTrue(UITestConditions.exists(consent))
        XCTAssertTrue(UITestConditions.text(UITestConditions.element(app, "recording-consent-status")).contains("동의 확인이 필요해요"))
        XCTAssertFalse(UITestConditions.element(app, "recording-library-panel").exists)
        capture(app, "recording-consent-light-unchecked")
        consent.tap()
        XCTAssertTrue(app.staticTexts["동의 확인됨"].waitForAppearance())
        capture(app, "recording-consent-light-checked")
        _ = try AppearanceUITestConditions.select(true, returningTo: app, testCase: self)
        XCTAssertTrue(app.staticTexts["동의 확인됨"].exists)
        capture(app, "recording-consent-dark-checked")
        consent.tap()
        XCTAssertTrue(app.staticTexts["동의 확인이 필요해요"].exists)
        capture(app, "recording-consent-dark-unchecked")
        consent.tap()
        XCTAssertTrue(app.staticTexts["동의 확인됨"].exists)
        UITestConditions.element(app, "recording-open-saved").tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "recording-library-panel")))
        XCTAssertTrue(UITestConditions.element(app, "saved-recordings-new").exists)
        XCTAssertFalse(UITestConditions.element(app, "recording-microphone-control").isHittable)
        capture(app, "saved-recordings-dark")
        _ = try AppearanceUITestConditions.select(false, returningTo: app, testCase: self)
        capture(app, "saved-recordings-light")
    }

    /// Synthetic state proves production pause/resume UI and theme, separately from microphone capture.
    @MainActor
    func testActiveAndPausedRecordingControlsAcrossAppearanceChanges() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "recording-session-visual", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"] + AppearanceUITestConditions.observationArguments
        app.launch()
        var original: AppearanceUITestConditions.Snapshot?
        defer {
            restoreAppearance(original, app: app)
            app.terminate()
        }
        for dark in [false, true] {
            _ = try AppearanceUITestConditions.select(dark, returningTo: app, testCase: self, captureOriginal: {
                if original == nil {
                    original = $0
                }
            })
            let suffix = dark ? "dark" : "light"
            let pause = UITestConditions.element(app, "recording-pause")
            XCTAssertTrue(UITestConditions.exists(pause))
            XCTAssertTrue(pause.isHittable)
            let position = pause.frame
            capture(app, "recording-active-\(suffix)-synthetic-state")
            pause.tap()
            let resume = UITestConditions.element(app, "recording-resume")
            XCTAssertTrue(UITestConditions.exists(resume))
            XCTAssertEqual(UITestConditions.text(UITestConditions.element(app, "recording-status")), "일시 정지됨")
            XCTAssertEqual(resume.frame.midX, position.midX, accuracy: 1)
            XCTAssertEqual(resume.frame.midY, position.midY, accuracy: 1)
            capture(app, "recording-paused-\(suffix)-synthetic-state")
            resume.tap()
            XCTAssertTrue(UITestConditions.exists(pause))
            XCTAssertEqual(UITestConditions.text(UITestConditions.element(app, "recording-status")), "녹음 중")
        }
    }

    @MainActor
    private func restoreAppearance(_ appearance: AppearanceUITestConditions.Snapshot?, app: XCUIApplication) {
        guard let appearance else { return }
        do { try AppearanceUITestConditions.restore(appearance, returningTo: app, testCase: self) }
        catch { XCTFail("Could not restore Simulator appearance: \(error)") }
    }

    @MainActor
    func testSavedMetadataAndTranscriptReviewRemainReadableAcrossLiveAppearanceChanges() throws {
        try inspect(extra: [], suffix: "default", dark: false, liveTheme: true, editTranscript: false)
    }

    /// Keeps the native keyboard, accessibility text size, scroll and save path under XCTest.
    @MainActor
    func testLargeTextKeepsTranscriptSaveReachableWithKeyboardVisible() throws {
        try inspect(extra: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"], suffix: "xxxl", dark: true, liveTheme: false, editTranscript: true)
    }

    /// Verify the Records detail independently of the standalone export controls.
    @MainActor
    func testLargeTextSavedRecordingCorrectionSurvivesReopening() throws {
        try RecordingTranscriptEditingUITestConditions.exerciseSavedRoute(testCase: self, reopenAfterSaving: true)
    }

    @MainActor
    func testSavedRecordingRowsRemainReadableInA320PointViewport() throws {
        try inspect(extra: ["-OROT_RECORDING_VISUAL_WIDTH", "320"], suffix: "320pt", dark: false, liveTheme: false, editTranscript: false)
    }

    /// Checks the real saved-list lane after returning from review, without a duplicate selection card.
    @MainActor
    func testSavedRecordingsSelectionSummaryReflowsAfterReturningFromReview() {
        let fixture = "test-persistence-" + UUID().uuidString.lowercased()
        let app = XCUIApplication()
        let originalOrientation = XCUIDevice.shared.orientation
        defer {
            XCUIDevice.shared.orientation = .portrait
            let cleanup = app.buttons["encounter-probe-cleanup"]
            if cleanup.exists {
                // Wait for persisted fixture removal before terminating its owning host.
                cleanup.tap()
                UITestConditions.value(UITestConditions.element(app, "encounter-probe-report"), equals: "cleaned")
            }
            app.terminate()
            XCUIDevice.shared.orientation = originalOrientation
        }
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech",
            "-OROT_TRANSCRIPTION_PROBE_MODE", "encounter-review",
            "-OROT_REVIEW_FIXTURE", fixture,
            "-OROT_REVIEW_MODE", "seed",
        ]
        app.launch()
        UITestConditions.value(UITestConditions.element(app, "encounter-probe-ready"), equals: "ready")
        let row = app.buttons.matching(identifier: "recording-details-\(fixture):ui-review").firstMatch
        FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll")
        row.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "encounter-review-panel")))
        UITestConditions.element(app, "navigation-back").tap()
        assertSavedRecordingLayout(app, row: row, sourceId: "\(fixture):ui-review")

        XCUIDevice.shared.orientation = .landscapeLeft
        assertSavedRecordingLayout(app, row: row, sourceId: "\(fixture):ui-review")
        XCUIDevice.shared.orientation = .portrait
        assertSavedRecordingLayout(app, row: row, sourceId: "\(fixture):ui-review")
    }

    @MainActor
    private func assertSavedRecordingLayout(_ app: XCUIApplication, row: XCUIElement, sourceId: String) {
        let lane = UITestConditions.element(app, "recording-library-lane")
        let play = app.buttons.matching(identifier: "recording-playback-list-button-\(sourceId)").firstMatch
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard lane.exists, row.exists, play.exists else { return false }
            let gap = play.frame.minX - row.frame.maxX
            let fitsLane = lane.frame.width > 0 && lane.frame.width <= 441
                && lane.frame.contains(row.frame) && lane.frame.contains(play.frame)
            let adjacent = gap >= -1 && gap <= 12
            return fitsLane && adjacent && row.isHittable && play.isHittable
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready]), .completed, app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "saved-recordings-selection-summary").exists)
    }

    @MainActor
    private func inspect(extra: [String], suffix: String, dark: Bool, liveTheme: Bool, editTranscript: Bool) throws {
        let app = XCUIApplication()
        RecordingFixtureUITestConditions.launch(app, extra: extra + AppearanceUITestConditions.observationArguments)
        var appearance: AppearanceUITestConditions.Snapshot?
        defer {
            if let appearance {
                do {
                    try AppearanceUITestConditions.restore(appearance, returningTo: app, testCase: self)
                } catch { XCTFail("Could not restore the owned Simulator's appearance: \(error)") }
            }
            app.terminate()
        }
        _ = try AppearanceUITestConditions.select(dark, returningTo: app, testCase: self, captureOriginal: { appearance = $0 })
        let row = try RecordingFixtureUITestConditions.select(app, testCase: self, allowTallRow: editTranscript)
        XCTAssertTrue(row.label.contains("Synthetic transcription test recording"))
        if editTranscript {
            XCTAssertTrue(row.label.contains("전사 전") && row.label.contains("00:02"), row.debugDescription)
        } else {
            XCTAssertTrue(app.staticTexts["전사 전"].exists)
            XCTAssertTrue(app.staticTexts["00:02"].exists)
        }
        if suffix == "320pt" {
            XCTAssertEqual(UITestConditions.element(app, "recording-review-scroll").frame.width, 320, accuracy: 0.5)
        }
        capture(app, "recording-library-list-\(suffix)")
        row.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "recording-detail")))
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "transcript-panel")))
        // No editor can present a keyboard before this read-only detail control is revealed.
        let duration = reveal(app, "recording-detail-duration", keyboardMayBeVisible: false)
        XCTAssertNotEqual(UITestConditions.text(duration), "길이 확인 불가")
        XCTAssertTrue(UITestConditions.element(app, "recording-detail-date").exists)
        XCTAssertTrue(UITestConditions.element(app, "recording-playback-button").exists)
        capture(app, "recording-library-detail-\(suffix)")
        if liveTheme || editTranscript {
            reveal(app, "transcript-create").tap()
            _ = reveal(app, "transcript-text-0")
            XCTAssertFalse(UITestConditions.element(app, "transcript-review-0").exists)
            XCTAssertFalse(UITestConditions.element(app, "transcript-engine-0").exists)
            XCTAssertFalse(UITestConditions.element(app, "transcript-runtime-0").exists)
            capture(app, "recording-transcript-review-\(suffix)")
        }
        if liveTheme {
            // Keep transcript content rendered while the real OS appearance changes in both directions.
            XCTAssertTrue(reveal(app, "transcript-text-0").exists)
            capture(app, "recording-transcript-review-light-live")
            _ = try AppearanceUITestConditions.select(true, returningTo: app, testCase: self)
            capture(app, "recording-transcript-review-dark-live")
            XCTAssertTrue(reveal(app, "transcript-text-0").exists)
            _ = try AppearanceUITestConditions.select(false, returningTo: app, testCase: self)
            XCTAssertTrue(reveal(app, "transcript-text-0").exists)
        }
        if editTranscript {
            reveal(app, "transcript-edit-0").tap()
            let input = FormUITestConditions.multilineInput(app, identifier: "transcript-input-0")
            try RecordingTranscriptEditingUITestConditions.replaceTallTranscript(input, with: "수정됨", in: app, scrollID: "recording-review-scroll")
            XCTAssertTrue(app.keyboards.firstMatch.waitForAppearance())
            capture(app, "recording-transcript-editor-\(suffix)")
            let save = UITestConditions.element(app, "transcript-save-0")
            try RecordingTranscriptEditingUITestConditions.tapSave(save, input: input, app: app, scrollID: "recording-review-scroll")
            XCTAssertEqual(UITestConditions.text(reveal(app, "transcript-text-0")), "수정됨")
        }
        // Preserve the measured full-frame scroll; the XXXL edit fixture observes both actions separately.
        let audioID = "recording-export-audio"
        for id in editTranscript ? [audioID, "recording-export-transcript"] : [audioID] {
            let action = reveal(app, id, maximumScrollFraction: 0.7)
            XCTAssertTrue(!editTranscript || app.buttons.matching(identifier: id).count == 1, "Expected one standalone export button: \(id)")
            XCTAssertTrue(action.isHittable && (!editTranscript || (action.isEnabled && action.elementType == .button)), id)
            capture(app, id == audioID ? "recording-export-panel-\(suffix)" : "recording-export-transcript-\(suffix)")
        }
    }

    @MainActor
    private func reveal(_ app: XCUIApplication, _ id: String, towardTop: Bool = false, maximumScrollFraction: CGFloat = 0.45, keyboardMayBeVisible: Bool = true) -> XCUIElement {
        RecordingFixtureUITestConditions.reveal(app, id, towardTop: towardTop, maximumScrollFraction: maximumScrollFraction, keyboardMayBeVisible: keyboardMayBeVisible)
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        RecordingFixtureUITestConditions.capture(app, name, testCase: self)
    }
}
