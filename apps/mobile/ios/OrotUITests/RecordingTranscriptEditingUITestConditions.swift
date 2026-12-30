import UIKit
import XCTest

@MainActor
enum RecordingTranscriptEditingUITestConditions {
    /// A multiline editor need not fit above the keyboard; its real input band must be reachable.
    static func replaceTallTranscript(_ input: XCUIElement, with text: String, in app: XCUIApplication, scrollID: String, panel: XCUIElement? = nil) throws {
        let scroll = UITestConditions.element(app, scrollID)
        let touchBand = try XCTUnwrap(FormUITestConditions.reveal(
            input, in: app, scroll: scroll, keyboardMayBeVisible: false, editorGesturePanel: panel, multilineTouchBand: true,
        ))
        let window = try XCTUnwrap(FormWindowOwnership.resolve(app, scroll: scroll, target: input))
        let current = try XCTUnwrap(input.value as? String)
        XCTAssertFalse(current.isEmpty)
        XCTAssertNotEqual(current, input.placeholderValue)
        XCTAssertTrue(input.isEnabled && input.isHittable)
        // Tap the text-bearing portion through its exact measured window, not the center of an oversized AX frame.
        let origin = window.coordinate(withNormalizedOffset: .zero)
        origin.withOffset(CGVector(
            dx: touchBand.minX + min(24, touchBand.width / 2) - window.frame.minX,
            dy: touchBand.minY + min(24, touchBand.height / 2) - window.frame.minY,
        )).tap()
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForAppearance())
        _ = try XCTUnwrap(FormUITestConditions.reveal(
            input, in: app, scroll: scroll, horizontalPosition: 0.9, editorGesturePanel: panel, multilineTouchBand: true,
        ))
        let keyboardPresent = keyboard.exists
        let editorExists = input.exists
        let editorEnabled = editorExists && input.isEnabled
        let editorHittable = editorExists && input.isHittable
        XCTAssertTrue(keyboardPresent, "Software keyboard dismissed before typing")
        XCTAssertTrue(editorEnabled, "Transcript editor is not enabled after focus")
        XCTAssertTrue(editorHittable, "Transcript editor is not hittable after focus")
        // The software keyboard alone is not a focus proof: verify selection/deletion in this exact UITextView.
        app.typeKey("a", modifierFlags: .command)
        app.typeText(XCUIKeyboardKey.delete.rawValue)
        let cleared = try XCTUnwrap(input.value as? String)
        XCTAssertTrue(cleared.isEmpty || cleared == input.placeholderValue)
        for character in text {
            app.typeText(String(character))
        }
        XCTAssertEqual(input.value as? String, text)
        XCTAssertTrue(keyboard.exists)
    }

    static func tapSave(_ save: XCUIElement, input: XCUIElement, app: XCUIApplication, scrollID: String, panel: XCUIElement? = nil) throws {
        // Unlike a multiline editor, the actual Save button must fit the unoccluded viewport.
        _ = try XCTUnwrap(FormUITestConditions.reveal(save, in: app, scrollID: scrollID, horizontalPosition: 0.9, avoiding: input, editorGesturePanel: panel))
        XCTAssertTrue(app.keyboards.firstMatch.exists && save.isEnabled && save.isHittable)
        save.tap()
    }

    /// Use the production saved-detail route and navigation adapter with one scoped synthetic source.
    static func exerciseSavedRoute(testCase: XCTestCase, reopenAfterSaving: Bool = false) throws {
        let app = XCUIApplication()
        let fixture = "test-persistence-" + UUID().uuidString.lowercased()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "speech",
            "-OROT_TRANSCRIPTION_PROBE_MODE", "encounter-review",
            "-OROT_REVIEW_FIXTURE", fixture, "-OROT_REVIEW_MODE", "seed",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-OROT_TEST_NAVIGATION_FOCUS_OBSERVATION", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()
        defer { app.terminate() } // The standard scoped fixture owner resets its synthetic stores even on failure.
        let ready = UITestConditions.element(app, "encounter-probe-ready")
        if reopenAfterSaving {
            var observed = "missing"
            // Bound preparation only. The editor/keyboard/Save oracle is unchanged.
            let preparation = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                guard ready.exists else { return false }
                observed = UITestConditions.text(ready)
                return observed == "ready" || observed.hasPrefix("failed")
            }, object: nil)
            let settled = XCTWaiter.wait(for: [preparation], timeout: 60) == .completed
            _ = try XCTUnwrap(settled && observed == "ready" ? true : nil,
                              "Saved recording fixture did not become ready; last observation \(observed)")
        } else {
            FixtureSetupUITestConditions.waitForReview(app)
        }
        RecordingFixtureUITestConditions.setReviewTools(app, open: false)
        let id = "navigation-route-scroll"
        let scroll = UITestConditions.element(app, id)
        let row = app.buttons.matching(identifier: "recording-details-\(fixture):ui-review").firstMatch
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scroll: scroll, keyboardMayBeVisible: false, readingEdgeBottom: false))
        XCTAssertTrue(row.isEnabled && row.isHittable)
        row.tap()
        XCTAssertTrue(RecordingFixtureUITestConditions.openSavedTranscript(app))
        let panel = UITestConditions.element(app, "recording-review-layout-primary")
        XCTAssertTrue(panel.exists)
        try verifySavedRouteTextSize(app, testCase: testCase)
        let edit = UITestConditions.element(app, "transcript-edit-0")
        _ = try XCTUnwrap(FormUITestConditions.reveal(edit, in: app, scrollID: id, keyboardMayBeVisible: false, editorGesturePanel: panel))
        edit.tap()
        let input = FormUITestConditions.multilineInput(app, identifier: "transcript-input-0")
        let corrected = "수정한 합성 전사"
        try replaceTallTranscript(input, with: corrected, in: app, scrollID: id, panel: panel)
        try tapSave(UITestConditions.element(app, "transcript-save-0"), input: input, app: app, scrollID: id, panel: panel)
        UITestConditions.value(UITestConditions.element(app, "transcript-text-0"), equals: corrected)
        XCTAssertFalse(input.exists)
        RecordingFixtureUITestConditions.capture(app, "saved-route-accessibility-xxxl-correction", testCase: testCase)
        if reopenAfterSaving {
            try reopenSavedRow(row, in: app, scroll: scroll, corrected: corrected)
            RecordingFixtureUITestConditions.capture(app, "saved-route-accessibility-xxxl-reopened", testCase: testCase)
        }
    }

    /// Leave the detail and reopen the same persisted synthetic source, not a new fixture.
    private static func reopenSavedRow(_ row: XCUIElement, in app: XCUIApplication, scroll: XCUIElement, corrected: String) throws {
        let back = try NavigationUITestConditions.backPresentation(app)
        XCTAssertTrue(back.action?.control.isHittable ?? true, "Saved recording Back is not reachable")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        _ = try XCTUnwrap(row.waitForExistence(timeout: 10) ? true : nil, "The same saved recording did not return to the list")
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scroll: scroll, keyboardMayBeVisible: false, readingEdgeBottom: false))
        XCTAssertTrue(row.isEnabled && row.isHittable)
        row.tap()
        _ = try XCTUnwrap(RecordingFixtureUITestConditions.openSavedTranscript(app) ? true : nil)
        let reopened = UITestConditions.element(app, "transcript-text-0")
        let panel = UITestConditions.element(app, "recording-review-layout-primary")
        _ = try XCTUnwrap(FormUITestConditions.reveal(reopened, in: app, scroll: scroll, keyboardMayBeVisible: false, editorGesturePanel: panel))
        XCTAssertEqual(UITestConditions.text(reopened), corrected)
        XCTAssertFalse(FormUITestConditions.multilineInput(app, identifier: "transcript-input-0").exists)
        XCTAssertFalse(app.keyboards.firstMatch.exists)
    }

    private static func verifySavedRouteTextSize(_ app: XCUIApplication, testCase: XCTestCase) throws {
        let marker = UITestConditions.element(app, "navigation-test-observation")
        var usable: (Data, String)?
        // The mounted fixture starts with "{}"; wait for its first usable unique-window sample.
        // Do not wait for the desired category, which would conceal a real UIKit trait regression.
        let observed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard marker.exists else { return false }
            let data = Data(UITestConditions.text(marker).utf8)
            guard let report = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let geometry = report["windowGeometry"] as? [String: Any],
                  let controls = geometry["dockControls"] as? [String: Any],
                  controls["visibleKeyWindowCount"] as? Int == 1,
                  let category = controls["contentSizeCategory"] as? String else { return false }
            usable = (data, category)
            return true
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [observed], on: [marker]), .completed)
        let (data, category) = try XCTUnwrap(usable)
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "saved-route-accessibility-xxxl"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
        XCTAssertEqual(category, "UICTContentSizeCategoryAccessibilityXXXL")
    }
}
