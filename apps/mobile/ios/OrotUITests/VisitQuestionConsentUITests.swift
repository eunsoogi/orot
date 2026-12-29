import Vision
import XCTest

/// The original synthetic workflow proves declined consent, cited review and explicit priority changes, not real provider inference.
final class VisitQuestionConsentUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// Public search follows only the grant saved in model settings. Without it nothing is sent and no chat sheet asks again.
    /// The settings owner, grant and search response are synthetic; no real provider account takes part.
    @MainActor
    func testPublicSearchSendsOnlyAfterTheSettingsGrant() {
        let app = XCUIApplication()
        defer { app.terminate() }
        app.launchArguments = ["-OROT_TEST_SCENARIO", "ai-feature-visit-questions", "-OROT_PUBLIC_SEARCH_CONSENT_PROBE", "synthetic"]
        app.launch()
        let status = node(app, "public-search-probe-status")
        let sheet = node(app, "inference-disclosure-sheet")
        XCTAssertTrue(node(app, "public-search-probe-start").waitForAppearance(), app.debugDescription)
        UITestConditions.value(status, equals: "idle · provider sends: 0")
        tapProbe(app, "public-search-probe-start", expecting: "consent_required · provider sends: 0")
        XCTAssertFalse(sheet.exists, app.debugDescription)
        tapProbe(app, "public-search-probe-grant", expecting: "granted · provider sends: 0")
        tapProbe(app, "public-search-probe-start", expecting: "success · provider sends: 1")
        XCTAssertFalse(sheet.exists, app.debugDescription)
    }

    /// Every changed status is final for its action, so an unexpected result ends the wait too.
    @MainActor
    private func tapProbe(_ app: XCUIApplication, _ id: String, expecting expected: String) {
        let button = node(app, id)
        let status = node(app, "public-search-probe-status")
        let previous = status.label
        XCTAssertTrue(button.exists && button.isHittable, app.debugDescription)
        button.tap()
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            status.exists && status.label != previous
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [settled]), .completed)
        XCTAssertEqual(status.label, expected)
    }

    @MainActor
    func testDeclinedRemoteConsentStopsSendsAndCitedQuestionsRemainReviewable() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        app.launchArguments = ["-OROT_TEST_SCENARIO", "visit-questions", "-OROT_VISIT_QUESTIONS_PROBE", "synthetic"]
        app.launch()
        tap(app, "visit-question-probe-decline-consent")
        UITestConditions.value(node(app, "visit-question-probe-consent-result"), equals: "외부 전송 동의 거절 · provider sends: 0")
        tap(app, "visit-question-probe-prepare")
        let metrics = node(app, "visit-question-probe-metrics")
        let failure = node(app, "visit-question-probe-failure")
        let finished = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in metrics.exists || failure.exists }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [finished]), .completed, app.debugDescription)
        XCTAssertTrue(metrics.exists, failure.exists ? UITestConditions.text(failure) : app.debugDescription)
        // Provider counts and opaque aliases are checked at the workflow boundary; this run retains native citation and OCR evidence.
        // Fixture semantic IDs identify the original questions, not whichever card now occupies an ordinal.
        var citationFrames: [CGRect] = []
        for identity in ["first", "second", "third"] {
            let citation = node(app, "visit-question-probe-citation-\(identity)")
            XCTAssertTrue(citation.exists)
            XCTAssertEqual(citation.label, "이 프로브에만 쓰는 합성 검사 기록입니다.")
            let frame = citation.frame
            XCTAssertFalse(frame.isEmpty)
            XCTAssertFalse(citationFrames.contains(frame))
            citationFrames.append(frame)
        }
        let third = node(app, "visit-question-probe-citation-third")
        reveal(third, in: app)
        XCTAssertTrue(third.isHittable)
        let priority = node(app, "visit-question-priority-2")
        reveal(priority, in: app)
        priority.tap()
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            priority.isSelected
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [changed]), .completed, app.debugDescription)
        try assertRenderedPriority(priority, in: app)
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "synthetic-cited-questions-explicit-priority"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// The synthetic provider is local; reviewed questions use the app's encrypted storage and survive a process restart.
    @MainActor
    func testReviewedQuestionsPersistAcrossRestartAndStayScopedToTheirVisit() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        app.launchArguments = ["-OROT_TEST_PROFILE", "next-visit-questions", "-OROT_VISIT_QUESTION_PERSISTENCE", "synthetic"]
        // Opt-in observation retains only selection, focus and length, never the question text.
        let observation = ProcessInfo.processInfo.environment["OROT_TEST_VISIT_QUESTION_INPUT_OBSERVATION"] == "1" ? EncounterInputObservation() : nil
        if let observation {
            app.launchArguments += ["-OROT_TEST_VISIT_QUESTION_INPUT_OBSERVATION", observation.run.uuidString]
        }
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "visit-persistence-ready"), in: app), app.debugDescription)
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-empty"), in: app), app.debugDescription)
        let generate = node(app, "next-visit-generate")
        _ = try XCTUnwrap(FormUITestConditions.reveal(generate, in: app, scrollID: "next-visit-questions-scroll"))
        XCTAssertTrue(generate.isHittable)
        generate.tap()
        let input = node(app, "next-visit-question-text-0")
        XCTAssertTrue(FormUITestConditions.replace(input, with: "합성 질문을 진료에서 확인할까요?", in: app, scrollID: "next-visit-questions-scroll", observeInput: observation.map { observer in
            { phase in observer.captureUIKit(phase, app: app, testCase: self) }
        }))
        let save = node(app, "next-visit-review-save")
        _ = try XCTUnwrap(FormUITestConditions.reveal(save, in: app, scrollID: "next-visit-questions-scroll", avoiding: input))
        XCTAssertTrue(save.isHittable)
        save.tap()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-list"), in: app), app.debugDescription)
        let snapshot = node(app, "visit-persistence-snapshot")
        let savedIDs = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let value = UITestConditions.text(snapshot)
            return value.hasPrefix("[\"") && value != "[]"
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [savedIDs]), .completed, app.debugDescription)
        let originalIDs = UITestConditions.text(snapshot)
        let originalProcess = UITestConditions.text(node(app, "visit-persistence-process"))
        XCTAssertFalse(originalProcess.isEmpty)
        app.terminate()
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "visit-persistence-ready"), in: app), app.debugDescription)
        XCTAssertNotEqual(UITestConditions.text(node(app, "visit-persistence-process")), originalProcess)
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-list"), in: app), app.debugDescription)
        UITestConditions.value(node(app, "visit-persistence-snapshot"), equals: originalIDs)
        // Fabric exposes the same rendered text as nested accessibility elements.
        let saved = app.staticTexts.matching(identifier: "합성 질문을 진료에서 확인할까요?").firstMatch
        _ = FormUITestConditions.reveal(saved, in: app, scrollID: "next-visit-questions-scroll", requireHittable: false)
        XCTAssertTrue(saved.exists, app.debugDescription)
        let edit = node(app, "next-visit-saved-edit")
        _ = try XCTUnwrap(FormUITestConditions.reveal(edit, in: app, scrollID: "next-visit-questions-scroll"))
        XCTAssertTrue(edit.isHittable)
        edit.tap()
        let restoredInput = node(app, "next-visit-question-text-0")
        try replaceRestoredQuestion(restoredInput, in: app, observation: observation)
        let resave = node(app, "next-visit-review-save")
        _ = try XCTUnwrap(FormUITestConditions.reveal(resave, in: app, scrollID: "next-visit-questions-scroll", avoiding: restoredInput))
        XCTAssertTrue(resave.isHittable)
        resave.tap()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-list"), in: app), app.debugDescription)
        let editedProcess = UITestConditions.text(node(app, "visit-persistence-process"))
        app.terminate()
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "visit-persistence-ready"), in: app), app.debugDescription)
        XCTAssertNotEqual(UITestConditions.text(node(app, "visit-persistence-process")), editedProcess)
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-list"), in: app), app.debugDescription)
        UITestConditions.value(node(app, "visit-persistence-snapshot"), equals: originalIDs)
        let edited = app.staticTexts.matching(identifier: "수정한 합성 질문을 확인할까요?").firstMatch
        _ = FormUITestConditions.reveal(edited, in: app, scrollID: "next-visit-questions-scroll", requireHittable: false)
        XCTAssertTrue(edited.exists, app.debugDescription)
        let changeVisit = node(app, "visit-persistence-switch")
        XCTAssertTrue(changeVisit.isHittable)
        changeVisit.tap()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-empty"), in: app), app.debugDescription)
        XCTAssertFalse(edited.exists)
        XCTAssertTrue(changeVisit.isHittable)
        changeVisit.tap()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-list"), in: app), app.debugDescription)
        _ = FormUITestConditions.reveal(edited, in: app, scrollID: "next-visit-questions-scroll", requireHittable: false)
        XCTAssertTrue(edited.exists, app.debugDescription)
    }

    /// The save runs on the app's encrypted database, whose native protection number moves when the app is left.
    /// Only the generated questions are synthetic.
    @MainActor
    func testQuestionsAreSavedAfterTheAppIsLeftAndReopened() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "next-visit-questions", "-OROT_VISIT_QUESTION_PERSISTENCE", "synthetic",
            "-OROT_VISIT_QUESTION_SAVE", "app",
        ]
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "visit-persistence-ready"), in: app), app.debugDescription)
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-empty"), in: app), app.debugDescription)
        let process = UITestConditions.text(node(app, "visit-persistence-process"))
        XCTAssertFalse(process.isEmpty)
        let generate = node(app, "next-visit-generate")
        _ = try XCTUnwrap(FormUITestConditions.reveal(generate, in: app, scrollID: "next-visit-questions-scroll"))
        XCTAssertTrue(generate.isHittable)
        generate.tap()
        let draft = node(app, "next-visit-question-text-0")
        XCTAssertTrue(FixtureSetupUITestConditions.appears(draft, in: app), app.debugDescription)
        let question = try XCTUnwrap(draft.value as? String)
        XCTAssertFalse(question.isEmpty)

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(FixtureSetupUITestConditions.wait(in: app) {
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, "The app did not reach the background")
        app.activate()
        XCTAssertTrue(FixtureSetupUITestConditions.wait(in: app) { app.state == .runningForeground })
        XCTAssertEqual(UITestConditions.text(node(app, "visit-persistence-process")), process)
        XCTAssertEqual(draft.value as? String, question)

        let save = node(app, "next-visit-review-save")
        _ = try XCTUnwrap(FormUITestConditions.reveal(save, in: app, scrollID: "next-visit-questions-scroll"))
        XCTAssertTrue(save.isHittable)
        save.tap()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "next-visit-saved-list"), in: app), app.debugDescription)
        let snapshot = node(app, "visit-persistence-snapshot")
        XCTAssertTrue(FixtureSetupUITestConditions.wait(in: app) {
            UITestConditions.text(snapshot).hasPrefix("[\"")
        }, app.debugDescription)
        XCTAssertEqual(UITestConditions.text(node(app, "visit-persistence-process")), process)
    }

    /// This persistence journey checks native editing, not keyboard Select All behavior.
    @MainActor
    private func replaceRestoredQuestion(_ input: XCUIElement, in app: XCUIApplication, observation: EncounterInputObservation?) throws {
        let original = "합성 질문을 진료에서 확인할까요?"
        let replacement = "수정한 합성 질문을 확인할까요?"
        let reference = try XCTUnwrap(FormUITestConditions.reveal(input, in: app, scrollID: "next-visit-questions-scroll"))
        XCTAssertTrue(input.isHittable)
        XCTAssertEqual(input.value as? String, original)
        input.tap()
        _ = try XCTUnwrap(FormUITestConditions.exposeFocusedInput(input, referenceSize: reference.size, in: app, scrollID: "next-visit-questions-scroll", observeFocusGesture: nil))
        let focused = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND hasKeyboardFocus == true", "next-visit-question-text-0"))
        XCTAssertTrue(focused.firstMatch.exists)
        observation?.captureUIKit(.beforeDelete, app: app, testCase: self)
        // Delete from the observed end of the restored value; exact-empty catches a misplaced cursor.
        input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: original.count))
        observation?.captureUIKit(.afterDelete, app: app, testCase: self)
        XCTAssertEqual(input.value as? String, "")
        observation?.captureUIKit(.beforeType, app: app, testCase: self)
        for character in replacement {
            app.typeText(String(character))
        }
        observation?.captureUIKit(.afterType, app: app, testCase: self)
        XCTAssertEqual(input.value as? String, replacement)
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ id: String) {
        let target = node(app, id)
        XCTAssertTrue(target.waitForAppearance(), app.debugDescription)
        reveal(target, in: app)
        let frame = target.frame
        XCTAssertTrue(!frame.isEmpty && app.frame.contains(frame), target.debugDescription)
        // Use the current measured button frame after the consent result has reflowed the standalone screen.
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.midX - app.frame.minX,
                                                                        dy: frame.midY - app.frame.minY)).tap()
    }

    @MainActor
    private func reveal(_ target: XCUIElement, in app: XCUIApplication) {
        let scroll = node(app, "visit-question-probe-scroll")
        // Drag the scroller's padding: multiline native editors inside the cards consume gestures through their own text viewport.
        FormUITestConditions.reveal(target, in: app, scrollID: "visit-question-probe-scroll",
                                    towardTop: target.frame.minY < scroll.frame.minY, horizontalPosition: 0.03)
    }

    @MainActor
    private func assertRenderedPriority(_ priority: XCUIElement, in app: XCUIApplication) throws {
        // The native accessible button replaces its Text child's AX label. Read only this button's rendered pixels, not another important card.
        let image = try XCTUnwrap(app.screenshot().image.cgImage)
        let scaleX = CGFloat(image.width) / app.frame.width
        let scaleY = CGFloat(image.height) / app.frame.height
        let frame = priority.frame.offsetBy(dx: -app.frame.minX, dy: -app.frame.minY)
        let crop = try XCTUnwrap(image.cropping(to: CGRect(x: frame.minX * scaleX, y: frame.minY * scaleY,
                                                           width: frame.width * scaleX, height: frame.height * scaleY)))
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["ko-KR"]
        try VNImageRequestHandler(cgImage: crop).perform([request])
        let rendered = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
        // The card paints the priority and its action as one phrase, so nothing is normalized before comparing.
        XCTAssertEqual(rendered, "중요 질문 우선순위 변경")
    }
}
