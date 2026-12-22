import XCTest

/// Verifies the prepared-question card on the native surface with synthetic content only.
final class ConversationVisitPreparationUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testLongPreparedQuestionKeepsAccessibleOrderWithLargeTextAndKeyboard() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "conversation-visual",
            "-OROT_TEST_CONVERSATION_VISIT_PREPARATION", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        let history = UITestConditions.element(app, "rag-conversation-history")
        let composer = UITestConditions.element(app, "rag-conversation-composer")
        let input = FormUITestConditions.multilineInput(app, identifier: "rag-conversation-input")
        let prepare = app.buttons.matching(identifier: "conversation-visit-prepare").firstMatch
        let observationStartedAt = Date().timeIntervalSince1970
        let initialWindows = app.windows
        let initialWindowCount = initialWindows.count
        let initialHistoryOwnerWindows = initialWindows.containing(
            .any,
            identifier: "rag-conversation-history",
        )
        let initialHistoryOwnerWindowCount = initialHistoryOwnerWindows.count
        let initialHistoryOwnerWindow = initialHistoryOwnerWindows.firstMatch
        let initialHistoryOwnerWindowExists = initialHistoryOwnerWindowCount == 1
            && initialHistoryOwnerWindow.exists
        let initialHistoryOwnerWindowFrame = initialHistoryOwnerWindowExists
            ? String(describing: initialHistoryOwnerWindow.frame)
            : "unavailable"
        let keyboard = app.keyboards.firstMatch
        let historyExists = UITestConditions.exists(history)
        let historyFrame = historyExists ? String(describing: history.frame) : "unavailable"
        let composerExists = composer.exists
        let composerFrame = composerExists ? String(describing: composer.frame) : "unavailable"
        let inputExists = UITestConditions.exists(input)
        let initialPrepareExists = prepare.exists
        let initialPrepareFrame = initialPrepareExists ? String(describing: prepare.frame) : "unavailable"
        let initialPrepareEnabledValue: Bool? = initialPrepareExists ? prepare.isEnabled : nil
        let initialPrepareHittableValue: Bool? = initialPrepareExists ? prepare.isHittable : nil
        let initialPrepareEnabled = initialPrepareEnabledValue.map { String($0) } ?? "unavailable"
        let initialPrepareHittable = initialPrepareHittableValue.map { String($0) } ?? "unavailable"
        let keyboardCount = app.keyboards.count
        let keyboardExists = keyboard.exists
        let keyboardFrame = keyboardExists ? String(describing: keyboard.frame) : "unavailable"
        let observationFinishedAt = Date().timeIntervalSince1970
        let screenshotStartedAt = Date().timeIntervalSince1970
        let initialScreenshot = XCTAttachment(screenshot: app.screenshot())
        let screenshotFinishedAt = Date().timeIntervalSince1970
        let observation = """
        observation startedAtUnixSeconds=\(observationStartedAt) finishedAtUnixSeconds=\(observationFinishedAt)
        orientation=\(XCUIDevice.shared.orientation.rawValue)
        window count=\(initialWindowCount) history-owner-window count=\(initialHistoryOwnerWindowCount) exists=\(initialHistoryOwnerWindowExists) frame=\(initialHistoryOwnerWindowFrame)
        prepare exists=\(initialPrepareExists) enabled=\(initialPrepareEnabled) hittable=\(initialPrepareHittable) frame=\(initialPrepareFrame)
        history exists=\(historyExists) frame=\(historyFrame)
        composer exists=\(composerExists) frame=\(composerFrame)
        input exists=\(inputExists)
        keyboard count=\(keyboardCount) exists=\(keyboardExists) frame=\(keyboardFrame)
        screenshot startedAtUnixSeconds=\(screenshotStartedAt) finishedAtUnixSeconds=\(screenshotFinishedAt)
        """
        // Preserve the launch-time window sample as diagnostic evidence; React Native may attach history after this snapshot.
        XCTContext.runActivity(named: "Visit preparation initial native geometry") { activity in
            let details = XCTAttachment(string: observation)
            details.name = "visit-preparation-action-geometry"
            details.lifetime = .keepAlways
            activity.add(details)
            initialScreenshot.name = "visit-preparation-action-screen"
            initialScreenshot.lifetime = .keepAlways
            activity.add(initialScreenshot)
        }
        XCTAssertTrue(historyExists && inputExists, observation)
        // The action is registered after React Native mounts, so keep its canonical wait before asserting its properties.
        let readyPrepareExists = UITestConditions.exists(prepare)
        let readinessObservationStartedAt = Date().timeIntervalSince1970
        let readyWindows = app.windows
        let readyWindowCount = readyWindows.count
        let readyHistoryOwnerWindows = readyWindows.containing(
            .any,
            identifier: "rag-conversation-history",
        )
        let readyHistoryOwnerWindowCount = readyHistoryOwnerWindows.count
        let readyHistoryOwnerWindow = readyHistoryOwnerWindows.firstMatch
        let readyHistoryOwnerWindowExists = readyHistoryOwnerWindowCount == 1
            && readyHistoryOwnerWindow.exists
        let readyHistoryOwnerWindowFrame = readyHistoryOwnerWindowExists
            ? String(describing: readyHistoryOwnerWindow.frame)
            : "unavailable"
        let readyPrepareFrame = readyPrepareExists ? String(describing: prepare.frame) : "unavailable"
        let readyPrepareEnabledValue: Bool? = readyPrepareExists ? prepare.isEnabled : nil
        let readyPrepareHittableValue: Bool? = readyPrepareExists ? prepare.isHittable : nil
        let readyPrepareEnabled = readyPrepareEnabledValue.map { String($0) } ?? "unavailable"
        let readyPrepareHittable = readyPrepareHittableValue.map { String($0) } ?? "unavailable"
        let readinessObservationFinishedAt = Date().timeIntervalSince1970
        let readinessObservation = """
        readiness startedAtUnixSeconds=\(readinessObservationStartedAt) finishedAtUnixSeconds=\(readinessObservationFinishedAt)
        history exists=\(historyExists) input exists=\(inputExists)
        window count=\(readyWindowCount) history-owner-window count=\(readyHistoryOwnerWindowCount) exists=\(readyHistoryOwnerWindowExists) frame=\(readyHistoryOwnerWindowFrame)
        prepare exists=\(readyPrepareExists) enabled=\(readyPrepareEnabled) hittable=\(readyPrepareHittable) frame=\(readyPrepareFrame)
        """
        XCTContext.runActivity(named: "Visit preparation ready native geometry") { activity in
            let details = XCTAttachment(string: readinessObservation)
            details.name = "visit-preparation-ready-geometry"
            details.lifetime = .keepAlways
            activity.add(details)
        }
        XCTAssertEqual(readyHistoryOwnerWindowCount, 1, readinessObservation)
        XCTAssertTrue(readyPrepareExists && readyPrepareEnabledValue == true, readinessObservation)
        RecordingFixtureUITestConditions.capture(app, "visit-preparation-action-before-scroll", testCase: self)
        // Largest text puts the action behind the floating composer. Each measured drag stays on the transcript beside it.
        XCTAssertNotNil(reveal(prepare, in: app, history: history))
        let postScrollObservationStartedAt = Date().timeIntervalSince1970
        let prepareExistsAfterScroll = prepare.exists
        let prepareHittableAfterScroll: Bool? = prepareExistsAfterScroll ? prepare.isHittable : nil
        let prepareFrameAfterScroll: CGRect? = prepareExistsAfterScroll ? prepare.frame : nil
        let postScrollObservationFinishedAt = Date().timeIntervalSince1970
        let postScrollHittableDescription = prepareHittableAfterScroll.map { String($0) } ?? "unavailable"
        let postScrollFrameDescription = prepareFrameAfterScroll.map { String(describing: $0) } ?? "unavailable"
        let postScrollObservation = """
        observation startedAtUnixSeconds=\(postScrollObservationStartedAt) finishedAtUnixSeconds=\(postScrollObservationFinishedAt)
        prepare exists=\(prepareExistsAfterScroll) hittable=\(postScrollHittableDescription) frame=\(postScrollFrameDescription)
        """
        XCTAssertTrue(prepareExistsAfterScroll && prepareHittableAfterScroll == true, postScrollObservation)
        if let prepareFrameAfterScroll {
            XCTAssertGreaterThanOrEqual(prepareFrameAfterScroll.height, 44, postScrollObservation)
        } else {
            XCTFail(postScrollObservation)
        }
        XCTAssertFalse(UITestConditions.element(app, "inline-visit-review").exists)
        RecordingFixtureUITestConditions.capture(app, "visit-preparation-before-explicit-action", testCase: self)

        prepare.tap()
        let answer = UITestConditions.element(app, "rag-conversation-answer-body")
        let review = UITestConditions.element(app, "inline-visit-review")
        let selection = UITestConditions.element(app, "inline-visit-select-0")
        let question = FormUITestConditions.multilineInput(app, identifier: "next-visit-question-text-0")
        let edit = app.buttons.matching(identifier: "next-visit-question-details-0").firstMatch
        let priority = UITestConditions.element(app, "next-visit-question-priority-0")
        let rationale = FormUITestConditions.multilineInput(app, identifier: "next-visit-question-rationale-0")
        let save = app.buttons.matching(identifier: "inline-visit-save").firstMatch

        XCTAssertTrue(UITestConditions.exists(answer) && UITestConditions.exists(review))
        XCTAssertTrue(UITestConditions.exists(selection) && UITestConditions.exists(edit))
        XCTAssertLessThanOrEqual(answer.frame.maxY, review.frame.minY + 1)
        // A prepared question starts as a preview. Its editor and priority appear only after the edit action.
        XCTAssertFalse(question.exists || priority.exists || rationale.exists, review.debugDescription)
        XCTAssertFalse(save.isEnabled)
        revealAndTap(selection, in: app, history: history)
        XCTAssertTrue(save.isEnabled)
        revealAndTap(edit, in: app, history: history)
        XCTAssertTrue(UITestConditions.exists(question) && UITestConditions.exists(priority) && UITestConditions.exists(rationale))
        XCTAssertEqual(question.value as? String, "진료 전에 지난 한 달 동안 증상이 처음 시작된 날짜와 강도를 기록한 시점, 복용 중인 약의 변경 시기, 수면과 활동량의 변화가 서로 어떤 순서로 나타났는지 의사에게 어떻게 설명하면 좋을까요?")
        let expectedAccessibilityOrder = [
            "next-visit-question-text-0",
            "next-visit-question-priority-0",
            "next-visit-question-rationale-0",
            "next-visit-question-details-0",
            "inline-visit-select-0",
            "inline-visit-save",
        ]
        // Opening the card leaves its long question above the screen; the order must hold there and with the question on screen.
        let orderAfterEdit = try accessibilityOrder(expectedAccessibilityOrder, of: history, in: app, stage: "after-edit")
        XCTAssertEqual(orderAfterEdit, expectedAccessibilityOrder)
        XCTAssertNotNil(reveal(question, in: app, history: history, towardTop: true))
        let observedAccessibilityOrder = try accessibilityOrder(expectedAccessibilityOrder, of: history, in: app, stage: "question-revealed")
        XCTAssertEqual(observedAccessibilityOrder, expectedAccessibilityOrder)
        // Record one native sample so an invalid AX frame is distinct from real row placement.
        let (questionFrame, priorityFrame, rationaleFrame) = (question.frame, priority.frame, rationale.frame)
        let (editFrame, selectionFrame, saveFrame) = (edit.frame, selection.frame, save.frame)
        let geometry = "history=\(history.frame) question=\(questionFrame) priority=\(priorityFrame) rationale=\(rationaleFrame) edit=\(editFrame) selection=\(selectionFrame) save=\(saveFrame)"
        XCTAssertLessThanOrEqual(questionFrame.maxY, priorityFrame.minY + 1, geometry)
        XCTAssertLessThanOrEqual(priorityFrame.maxY, rationaleFrame.minY + 1, geometry)
        XCTAssertLessThanOrEqual(rationaleFrame.maxY, editFrame.minY + 1, geometry)
        XCTAssertLessThanOrEqual(editFrame.maxX, selectionFrame.minX + 1, geometry)
        XCTAssertLessThanOrEqual(selectionFrame.maxY, saveFrame.minY + 1, geometry)
        RecordingFixtureUITestConditions.capture(app, "visit-preparation-question-at-accessibility-xxxl", testCase: self)

        revealAndTap(question, in: app, history: history, towardTop: true)
        ConversationComposerDockUITestConditions.waitForVisibleKeyboard(in: app)
        RecordingFixtureUITestConditions.capture(app, "visit-preparation-question-focused-at-accessibility-xxxl", testCase: self)
        // The complete long question is taller than the space above the keyboard; its editor must stay on screen.
        XCTAssertTrue(question.frame.intersects(history.frame), question.debugDescription)
        let focused = app.textViews.matching(NSPredicate(format: "identifier == %@ AND hasKeyboardFocus == true", "next-visit-question-text-0"))
        XCTAssertTrue(focused.firstMatch.exists, question.debugDescription)
        XCTAssertTrue(app.keyboards.firstMatch.exists)
        XCTAssertTrue(input.exists && input.isHittable)
        // The composer floats over the transcript unless VoiceOver docks it. Require a readable part of the focused
        // editor in the measured space above both the composer and the keyboard, not separate container frames.
        let editorAboveComposer = try XCTUnwrap(reveal(question, in: app, history: history, towardTop: true))
        XCTAssertGreaterThanOrEqual(editorAboveComposer.height, 44)
        XCTAssertLessThanOrEqual(editorAboveComposer.maxY, composer.frame.minY + 1)
        XCTAssertTrue(focused.firstMatch.exists, "Scrolling the focused editor must not end editing")
        XCTAssertLessThanOrEqual(composer.frame.maxY, app.keyboards.firstMatch.frame.minY + 1)
        RecordingFixtureUITestConditions.capture(app, "visit-preparation-question-keyboard-at-accessibility-xxxl", testCase: self)
    }

    /// Read the prepared block's interactive sequence and keep each frame, so list order can be compared with screen order.
    /// The tagged review view has no children of its own, so read from the transcript that holds every target.
    @MainActor
    private func accessibilityOrder(_ identifiers: [String], of transcript: XCUIElement, in app: XCUIApplication, stage: String) throws -> [String] {
        let observed = try AccessibilityReadingOrder.elements(in: transcript.snapshot(), matching: identifiers)
            .map { (identifier: $0.identifier, frame: $0.frame) }
        let details = XCTAttachment(string: observed.map { "\($0.identifier) \($0.frame)" }.joined(separator: "\n"))
        details.name = "visit-preparation-accessibility-order-\(stage)"
        details.lifetime = .keepAlways
        add(details)
        print("OROT_VISIT_ACCESSIBILITY_ORDER stage=\(stage) \(observed)")
        RecordingFixtureUITestConditions.capture(app, "visit-preparation-order-\(stage)", testCase: self)
        let order = observed.map(\.identifier)
        XCTAssertEqual(AccessibilityReadingOrder.miscounted(identifiers, in: order), [], "Each control must appear once before its order counts: \(stage)")
        return order
    }

    /// Bring a control, or the leading 44 points of one taller than the transcript, above the floating composer.
    /// Drag the transcript's side padding because question editors consume a drag that starts on their text.
    @MainActor
    private func reveal(_ target: XCUIElement, in app: XCUIApplication, history: XCUIElement, towardTop: Bool = false) -> CGRect? {
        FormUITestConditions.reveal(target, in: app, scroll: history, towardTop: towardTop, horizontalPosition: 0.03,
                                    requireHittable: false, maximumScrollFraction: 0.7, readingEdgeBottom: false)
    }

    /// Tap inside the measured visible part; the centre of a control taller than the transcript can still be covered.
    @MainActor
    private func revealAndTap(_ target: XCUIElement, in app: XCUIApplication, history: XCUIElement, towardTop: Bool = false) {
        guard let visible = reveal(target, in: app, history: history, towardTop: towardTop) else {
            XCTFail(target.debugDescription)
            return
        }
        XCTAssertGreaterThanOrEqual(visible.width, 44, target.debugDescription)
        XCTAssertGreaterThanOrEqual(visible.height, 44, target.debugDescription)
        app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: visible.midX - app.frame.minX, dy: visible.midY - app.frame.minY)).tap()
    }
}
