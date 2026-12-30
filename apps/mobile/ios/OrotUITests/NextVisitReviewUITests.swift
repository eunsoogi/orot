import XCTest

/// Keeps the synthetic session boundary explicit while testing review actions and system appearance changes.
final class NextVisitReviewUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testCitedReviewSaveCancelAndReloadRetainTheSavedQuestionsAcrossAppearanceChanges() throws {
        try AppearanceUITestConditions.verifyObservationContract()
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_PROFILE", "next-visit-questions", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"] + AppearanceUITestConditions.observationArguments
        app.launch()
        var appearance: AppearanceUITestConditions.Snapshot?
        defer {
            if let appearance {
                do {
                    try AppearanceUITestConditions.restore(appearance, returningTo: app, testCase: self)
                } catch {
                    XCTFail("Could not restore the owned Simulator's appearance: \(error)")
                }
            }
            app.terminate()
        }
        let boundary = node(app, "next-visit-probe-boundary")
        XCTAssertTrue(UITestConditions.exists(boundary))
        XCTAssertEqual(UITestConditions.text(boundary), "합성 화면 흐름 · 실제 AI 제공자와 영구 저장소는 검증하지 않음")
        // The native tools modal hides the application accessibility tree; close it before observing the actual screen theme.
        tap(app, "next-visit-probe-close-tools")
        _ = try AppearanceUITestConditions.select(false, returningTo: app, testCase: self, captureOriginal: { appearance = $0 })
        DebugUITestConditions.dismissWarningToast(app)
        let scroll = node(app, "next-visit-questions-scroll")
        XCTAssertTrue(UITestConditions.exists(scroll))
        // The test ID belongs to React's accessibility container. Compare the actual UIKit scroll viewport across keyboard dismissal.
        let viewport = scroll.scrollViews.firstMatch
        XCTAssertTrue(UITestConditions.exists(viewport))
        let initialViewport = viewport.frame
        try captureViewport(app, container: scroll, viewport: viewport, stage: "initial")
        XCTAssertTrue(app.staticTexts["합성 진료 예약"].exists)
        try reveal(app, "next-visit-generate")
        tap(app, "next-visit-generate")
        XCTAssertTrue(UITestConditions.exists(node(app, "next-visit-generation-loading")))
        tap(app, "next-visit-probe-tools")
        tap(app, "next-visit-probe-complete-generation")
        try reveal(app, "next-visit-caveat-conflicting_records")
        top(app)
        capture(app, "edit-questions-light")
        try reveal(app, "next-visit-source-0-0")
        tap(app, "next-visit-source-0-0")
        UITestConditions.value(node(app, "next-visit-source-content"), equals: "합성 기록에서 가져온 예시 문장입니다.")
        tap(app, "next-visit-source-close")
        top(app)
        replace(app, "검토해 수정한 합성 질문?")
        try NavigationPageActionUITestConditions.requireKeyboardAction(node(app, "next-visit-review-save"), in: app, testCase: self)
        XCTAssertEqual(node(app, "next-visit-question-text-0").value as? String, "검토해 수정한 합성 질문?")
        tap(app, "next-visit-review-save")
        UITestConditions.value(node(app, "next-visit-save-message"), equals: "검토한 질문을 이 예약에 저장했어요.")
        try savedQuestion(app)
        try reveal(app, "next-visit-saved-edit")
        top(app)
        capture(app, "saved-questions-light")
        _ = try AppearanceUITestConditions.select(true, returningTo: app, testCase: self)
        XCTAssertTrue(node(app, "next-visit-title").exists)
        capture(app, "saved-questions-dark")
        try reveal(app, "next-visit-saved-edit")
        tap(app, "next-visit-saved-edit")
        top(app)
        capture(app, "edit-questions-dark")
        _ = try AppearanceUITestConditions.select(false, returningTo: app, testCase: self)
        top(app)
        // A short edit still opens the keyboard before cancel and the viewport restoration check.
        replace(app, "임시")
        try NavigationPageActionUITestConditions.requireKeyboardAction(node(app, "next-visit-review-cancel"), in: app, testCase: self)
        XCTAssertEqual(node(app, "next-visit-question-text-0").value as? String, "임시")
        tap(app, "next-visit-review-cancel")
        try savedQuestion(app)
        XCTAssertFalse(app.staticTexts["임시"].exists)
        try captureViewport(app, container: scroll, viewport: viewport, stage: "restored")
        XCTAssertEqual(viewport.frame.height, initialViewport.height, accuracy: 0.5)
        try NavigationUITestConditions.scrollToBottom(app, "next-visit-questions-scroll")
        capture(app, "saved-questions-bottom-clear")
        tap(app, "next-visit-probe-tools")
        tap(app, "next-visit-probe-reload-screen")
        try savedQuestion(app)
        // Check the preserved caveat once after rehydration; repeating this bottom trip after every text assertion adds no boundary.
        try reveal(app, "next-visit-caveat-conflicting_records")
    }

    @MainActor
    func testSaveRemainsAboveTheActualKeyboardWhileEditingTheThirdQuestion() throws {
        try verifyKeyboardSavePosition(expectsRightRail: false)
    }

    @MainActor
    func testDuoRightRailKeepsKeyboardSaveInsideTheContentLane() throws {
        try verifyKeyboardSavePosition(expectsRightRail: true)
    }

    /// Duo keeps the heading and save action in content; the shared iPhone fixture checks keyboard reachability only.
    @MainActor
    private func verifyKeyboardSavePosition(expectsRightRail: Bool) throws {
        let app = XCUIApplication()
        // The removed editor is retained here only as a synthetic screen; keyboard and navigation remain native.
        app.launchArguments = ["-OROT_TEST_PROFILE", "next-visit-questions", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        let diagnostic = ProcessInfo.processInfo.environment["OROT_TEST_THIRD_QUESTION_DIAGNOSTIC"] == "1"
        if diagnostic {
            app.launchArguments += ["-OROT_TEST_VISIT_QUESTION_INPUT_OBSERVATION", UUID().uuidString, "-OROT_TEST_VISIT_QUESTION_TARGET", "third"]
        }
        let saveDiagnostic = ProcessInfo.processInfo.environment["OROT_TEST_RETAINED_SAVE_DIAGNOSTIC"] == "1"
        if saveDiagnostic || expectsRightRail {
            app.launchArguments += ["-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-OROT_TEST_NAVIGATION_FOCUS_OBSERVATION", "YES"]
        }
        app.launch()
        defer { app.terminate() }
        XCTAssertTrue(UITestConditions.exists(node(app, "next-visit-probe-boundary")))
        tap(app, "next-visit-probe-close-tools")
        NavigationUITestConditions.route(app, markers: ["next-visit-questions-scroll"])
        let presentation = try NavigationUITestConditions.backPresentation(app)
        presentation.action.map { XCTAssertEqual($0.control.label, "이전 화면으로 돌아가기") }
        if expectsRightRail {
            let back = try XCTUnwrap(presentation.action)
            XCTAssertTrue(node(app, "next-visit-question-columns-primary").frame.contains(node(app, "next-visit-title").frame))
            XCTAssertEqual(back.toolbar.frame.width, 48, accuracy: 0.5)
            XCTAssertGreaterThan(back.toolbar.frame.midX, app.frame.midX)
        }
        XCTAssertFalse(node(app, "next-visit-questions-back").exists)
        XCTAssertTrue(UITestConditions.exists(node(app, "next-visit-appointment-time")))
        XCTAssertEqual(node(app, "next-visit-provider-select").label, "AI 선택 또는 변경, 합성 제공자")
        try reveal(app, "next-visit-generate")
        tap(app, "next-visit-generate")
        tap(app, "next-visit-probe-tools")
        tap(app, "next-visit-probe-complete-generation")
        XCTAssertTrue(UITestConditions.exists(node(app, "next-visit-review-save")))
        try NavigationUITestConditions.scrollToBottom(app, "next-visit-questions-scroll")
        let input = node(app, "next-visit-question-text-2")
        let revealed = try XCTUnwrap(FormUITestConditions.reveal(input, in: app, scrollID: "next-visit-questions-scroll"))
        let currentFrame = input.frame
        let appFrame = app.frame
        let scrollFrame = node(app, "next-visit-questions-scroll").frame
        let viewport = try XCTUnwrap(FormScrollGeometry.current(application: appFrame, scroll: scrollFrame, keyboard: nil, input: nil, referenceSize: nil))
        XCTAssertEqual(currentFrame, revealed, "Tap only the same measured field that was revealed")
        XCTAssertTrue(input.exists && input.isHittable && viewport.contains(currentFrame) && viewport.viewport.contains(currentFrame), app.debugDescription)
        if diagnostic {
            EncounterInputObservation.captureThirdQuestionState(app, input: input, revealed: revealed, phase: "before-tap", testCase: self)
        }
        // XCTest's default activation point landed just outside this measured field; use its actual visible center.
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: currentFrame.midX - appFrame.minX, dy: currentFrame.midY - appFrame.minY)).tap()
        if diagnostic {
            EncounterInputObservation.captureThirdQuestionState(app, input: input, revealed: revealed, phase: "after-tap", testCase: self)
            throw XCTSkip("Third-question focus diagnostic captured before keyboard and save assertions")
        }
        XCTAssertTrue(UITestConditions.exists(app.keyboards.firstMatch))
        let marker = node(app, "ai-feature-visit-questions-keyboard-visible")
        XCTAssertTrue(UITestConditions.exists(marker))
        let parts = marker.label.split(separator: ":")
        XCTAssertEqual(parts.count, 3)
        guard parts.count == 3 else { return }
        XCTAssertEqual(parts[0], "keyboard-visible")
        let keyboardTop = try XCTUnwrap(Double(parts[1]))
        let keyboardHeight = try XCTUnwrap(Double(parts[2]))
        XCTAssertGreaterThan(keyboardHeight, 0)
        // UIKit's event includes the 44-point input assistant; XCUI's Keyboard element contains only the keys. Require the actual visible panel inside the complete event frame.
        let keyboard = app.keyboards.firstMatch.frame
        XCTAssertTrue(keyboard.intersects(app.frame))
        XCTAssertGreaterThan(keyboard.height, 0)
        XCTAssertGreaterThanOrEqual(keyboard.minY, keyboardTop)
        XCTAssertLessThanOrEqual(keyboard.maxY, keyboardTop + keyboardHeight + 1)
        let save = node(app, "next-visit-review-save")
        _ = try XCTUnwrap(FormUITestConditions.reveal(save, in: app, scrollID: "next-visit-questions-scroll", avoiding: input))
        XCTAssertTrue(app.keyboards.firstMatch.exists, "Save must be reachable while editing with the keyboard visible")
        if saveDiagnostic {
            EncounterInputObservation.captureSaveNavigationState(app, input: input, testCase: self)
            throw XCTSkip("Keyboard and save navigation diagnostic captured before feature assertions")
        }
        if expectsRightRail {
            try NavigationGeometryUITestConditions.assertKeyboardSavePlacement(app, save: save, keyboardTop: keyboardTop, testCase: self)
        }
        XCTAssertTrue(save.exists && save.isHittable)
        guard save.exists, save.isHittable, app.keyboards.firstMatch.exists else { return }
        XCTAssertLessThanOrEqual(save.frame.maxY, keyboardTop)
        capture(app, "visit-questions-keyboard-save-action")
        save.tap()
        UITestConditions.value(node(app, "next-visit-save-message"), equals: "검토한 질문을 이 예약에 저장했어요.")
        capture(app, "visit-questions-after-save")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["next-visit-probe-home"])
    }

    @MainActor
    private func savedQuestion(_ app: XCUIApplication) throws {
        top(app)
        let saved = app.staticTexts["next-visit-saved-question-text-0"]
        FormUITestConditions.reveal(saved, in: app, scrollID: "next-visit-questions-scroll", requireHittable: false)
        XCTAssertTrue(node(app, "next-visit-saved-list").exists)
        try RenderedTextUITestConditions.verify(saved, equals: "검토해 수정한 합성 질문?", in: app, testCase: self)
    }

    @MainActor
    private func replace(_ app: XCUIApplication, _ text: String) {
        // This modal does not reliably honor hardware Command-A; use its visible native selection action.
        FormUITestConditions.replace(node(app, "next-visit-question-text-0"), with: text, in: app, scrollID: "next-visit-questions-scroll", useNativeSelectAllMenu: true)
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ id: String) {
        let target = node(app, id)
        XCTAssertTrue(UITestConditions.exists(target))
        XCTAssertTrue(target.isHittable, target.debugDescription)
        guard target.exists, target.isHittable else { return }
        target.tap()
    }

    @MainActor
    private func reveal(_ app: XCUIApplication, _ id: String) throws {
        _ = try XCTUnwrap(FormUITestConditions.reveal(node(app, id), in: app, scrollID: "next-visit-questions-scroll"))
    }

    @MainActor
    private func top(_ app: XCUIApplication) {
        FormUITestConditions.reveal(node(app, "next-visit-title"), in: app, scrollID: "next-visit-questions-scroll", towardTop: true)
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func captureViewport(_ app: XCUIApplication, container: XCUIElement, viewport: XCUIElement, stage: String) throws {
        let report: [String: Any] = ["stage": stage, "container": String(describing: container.frame),
                                     "viewport": String(describing: viewport.frame), "application": String(describing: app.frame),
                                     "keyboardVisible": app.keyboards.firstMatch.exists]
        let data = try JSONSerialization.data(withJSONObject: report)
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "review-viewport-\(stage)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
