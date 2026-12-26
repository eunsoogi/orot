import XCTest

/// Keeps current continuous-entry acceptance independent of legacy manual-session journeys.
@MainActor
final class ConversationContinuousEntryUITests: OrotFailFastTestCase {
    /// A new independent journey uses automatic continuous identity, not the removed manual-history UI.
    /// The sender/selection are synthetic; storage, process restart, frames and keyboard targets are real.
    func testContinuousEntryRestoresChoiceBoundaryAfterRestart() throws {
        let app = XCUIApplication()
        let launchArguments = ["-OROT_TEST_SCENARIO", "conversation-retention", "-OROT_TEST_CONTINUOUS_RETENTION", "YES", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        let measureColdUsability = ProcessInfo.processInfo.environment["OROT_TEST_COLD_RESTORE_USABILITY"] == "YES"
        let observeTimestamps = !measureColdUsability && ProcessInfo.processInfo.environment["OROT_TEST_RETENTION_BASELINE"] != "YES"
        app.launchArguments = launchArguments + (observeTimestamps ? ["-OROT_TEST_RETENTION_CLOCK", "send"] : [])
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        guard try send(app, closeKeyboardForTimestamp: observeTimestamps) else { return }
        app.buttons["retention-probe-release"].tap()
        XCTAssertTrue(UITestConditions.exists(app.staticTexts["Synthetic committed response"]))
        observe(app, "dispatches:1 completions:1 previews:0")
        if observeTimestamps {
            try assertTimestampAgesWithoutMovingTranscript(in: app)
        }
        app.terminate()
        app.launchArguments = launchArguments + (observeTimestamps ? ["-OROT_TEST_RETENTION_CLOCK", "restore"] : [])
        let restored = try ConversationHistoryUITestConditions.launchRestoredAnswer(app, measureColdUsability: measureColdUsability, testCase: self)
        guard !measureColdUsability else { return }
        // At the assistant's exact 24-hour boundary, each bubble must retain its own original local date.
        if observeTimestamps {
            try assertTimestamps(in: app, user: "Jan 2, 2035", assistant: "Jan 3, 2035", phase: "restored")
        }
        let divider = UITestConditions.element(app, "conversation-choices-divider")
        let choices = UITestConditions.element(app, "conversation-quick-choices")
        let history = UITestConditions.element(app, "rag-conversation-history")
        let headings = divider.children(matching: .staticText).matching(NSPredicate(format: "label == %@", "이전 대화")) // The heading wrapper contains a matching React Native accessibility text node.
        XCTAssertTrue(UITestConditions.exists(divider) && headings.count == 1 && divider.frame.contains(headings.element.frame))
        XCTAssertGreaterThan(divider.frame.width, 200)
        XCTAssertLessThanOrEqual(restored.frame.maxY, divider.frame.minY)
        for identifier in ["conversation-open-possibilities", "conversation-open-visit-questions", "daily-report-request"] {
            let action = app.buttons[identifier]
            XCTAssertTrue(UITestConditions.exists(action), identifier)
            FormUITestConditions.reveal(action, in: app, scroll: history)
            XCTAssertTrue(action.isHittable, identifier)
            XCTAssertGreaterThanOrEqual(action.frame.height, 44)
            XCTAssertGreaterThanOrEqual(action.frame.minY, divider.frame.maxY)
        }
        XCTAssertFalse(app.buttons["conversation-open-health-summary"].exists, "Health Record Summary is never offered")
        FormUITestConditions.reveal(choices, in: app, scroll: history, requireHittable: false)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "continuous-restored-choice-boundary"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        guard try send(app, question: "Synthetic new turn") else { return }
        let input = UITestConditions.element(app, "rag-conversation-input")
        ConversationComposerDockUITestConditions.waitForVisibleKeyboard(in: app)
        // A preview can precede the native keyboard/layout animation's final hit-test frame.
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            input.isHittable && input.frame.maxY <= app.keyboards.firstMatch.frame.minY
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [input, app.keyboards.firstMatch]), .completed)
        XCTAssertTrue(input.isHittable)
        XCTAssertLessThanOrEqual(input.frame.maxY, app.keyboards.firstMatch.frame.minY)
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "conversation-choices-divider").count, 1)
        // User text has no testID; RN exposes both its parent and nested span with the same label.
        let newTurn = app.staticTexts.matching(NSPredicate(format: "label == %@", "Synthetic new turn")).allElementsBoundByIndex
        XCTAssertFalse(newTurn.isEmpty)
        for text in newTurn {
            XCTAssertLessThanOrEqual(divider.frame.maxY, text.frame.minY)
        }
        let keyboardCapture = XCTAttachment(screenshot: app.screenshot())
        keyboardCapture.name = "continuous-restored-new-turn-keyboard"
        keyboardCapture.lifetime = .keepAlways
        add(keyboardCapture)
        app.launchArguments = launchArguments
        assertRootTabComposer(app)
    }

    /// Age the real transcript in place and read geometry before any follow-up gesture.
    private func assertTimestampAgesWithoutMovingTranscript(in app: XCUIApplication) throws {
        let question = app.staticTexts["Synthetic retention question"].firstMatch
        let answer = app.staticTexts.matching(identifier: "rag-conversation-answer-body").firstMatch
        let history = UITestConditions.element(app, "rag-conversation-history")
        try assertTimestamps(in: app, user: "11:59 PM", assistant: "12:01 AM", phase: "recent")
        let originalQuestionY = question.frame.minY - history.frame.minY
        let originalAnswerY = answer.frame.minY - history.frame.minY
        let advance = app.buttons["retention-probe-age-submission"]
        XCTAssertTrue(advance.exists && advance.isHittable)
        advance.tap()

        let receipt = UITestConditions.element(app, "conversation-message-receipt")
        let aged = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            receipt.exists && receipt.label.contains("Jan 2, 2035")
        }, object: nil)
        // Wait on the existing shared minute tick. Only the selected messages receive the advanced display time.
        XCTAssertEqual(UITestConditions.wait(for: [aged], on: [receipt]), .completed)
        XCTAssertEqual(question.frame.minY - history.frame.minY, originalQuestionY, accuracy: 1)
        XCTAssertEqual(answer.frame.minY - history.frame.minY, originalAnswerY, accuracy: 1)
        try assertTimestamps(in: app, user: "Jan 2, 2035", assistant: "12:01 AM", phase: "submission-aged", reveal: false)
    }

    /// Compare the native text and its painted glyphs, with separate expectations for spoken submission context.
    private func assertTimestamps(in app: XCUIApplication, user: String, assistant: String, phase: String, reveal: Bool = true) throws {
        let receipt = UITestConditions.element(app, "conversation-message-receipt")
        let timestamp = UITestConditions.element(app, "conversation-answer-timestamp")
        XCTAssertTrue(UITestConditions.exists(receipt))
        XCTAssertTrue(UITestConditions.exists(timestamp))
        let history = UITestConditions.element(app, "rag-conversation-history")
        let question = app.staticTexts["Synthetic retention question"].firstMatch
        let answer = app.staticTexts.matching(identifier: "rag-conversation-answer-body").firstMatch
        if reveal {
            XCTAssertNotNil(FormUITestConditions.reveal(receipt, in: app, scroll: history, towardTop: true, requireHittable: false))
        }
        let receiptSample = RenderedTextUITestConditions.sample(receipt, in: app)
        let timestampSample = RenderedTextUITestConditions.sample(timestamp, in: app)
        XCTAssertTrue(history.frame.contains(receiptSample.frame))
        XCTAssertTrue(history.frame.contains(timestampSample.frame))
        XCTAssertLessThanOrEqual(question.frame.maxY, receiptSample.frame.minY)
        XCTAssertLessThanOrEqual(receiptSample.frame.maxY, answer.frame.minY)
        XCTAssertLessThanOrEqual(answer.frame.maxY, timestampSample.frame.minY)
        try RenderedTextUITestConditions.verify(receiptSample, equals: "\(user) 보냄", accessibleText: "질문 제출 시각 \(user) 보냄 \(user)", ocrAlternative: nil, attachmentName: "\(phase)-user-timestamp", testCase: self)
        try RenderedTextUITestConditions.verify(timestampSample, equals: assistant, accessibleText: assistant, attachmentName: "\(phase)-assistant-timestamp", testCase: self)
    }

    /// Exercise the nested Conversation composer with its parent Overview tab selected.
    private func assertRootTabComposer(_ app: XCUIApplication) {
        app.terminate()
        app.launchArguments += ["-OROT_TEST_RETENTION_ROOT_TABS", "YES"]
        app.launch()
        let input = UITestConditions.element(app, "rag-conversation-input")
        let tab = app.buttons["navigation-tab-overview"]
        XCTAssertTrue(UITestConditions.exists(input))
        XCTAssertTrue(UITestConditions.exists(tab))
        XCTAssertTrue(tab.isSelected && tab.isHittable)
        XCTAssertTrue(input.isHittable)
        // On this ordinary portrait iPhone, navigation must actually be below the composer.
        XCTAssertGreaterThan(tab.frame.minY, app.frame.midY)
        XCTAssertLessThanOrEqual(input.frame.maxY, tab.frame.minY)
        let resting = XCTAttachment(screenshot: app.screenshot())
        resting.name = "ordinary-iphone-root-tabs-composer"
        resting.lifetime = .keepAlways
        add(resting)
        input.tap()
        input.typeText("Synthetic bottom tab keyboard")
        ConversationComposerDockUITestConditions.waitForVisibleKeyboard(in: app)
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            input.isHittable && input.frame.maxY <= app.keyboards.firstMatch.frame.minY
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [input, app.keyboards.firstMatch]), .completed)
        XCTAssertEqual(input.value as? String, "Synthetic bottom tab keyboard")
        XCTAssertTrue(input.isHittable)
        XCTAssertLessThanOrEqual(input.frame.maxY, app.keyboards.firstMatch.frame.minY)
        let keyboard = XCTAttachment(screenshot: app.screenshot())
        keyboard.name = "ordinary-iphone-root-tabs-keyboard"
        keyboard.lifetime = .keepAlways
        add(keyboard)
    }

    private func observe(_ app: XCUIApplication, _ expected: String) {
        app.buttons["retention-probe-refresh"].tap()
        let label = app.staticTexts["retention-probe-status"]
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", expected), object: label)
        XCTAssertEqual(UITestConditions.wait(for: [expectation], on: [label]), .completed, label.debugDescription)
    }

    private func composerOwner(in app: XCUIApplication) -> String? {
        let status = app.staticTexts["retention-probe-status"]
        let owner = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .notRunning || (status.exists && (status.label.contains("composer:ready") || status.label.contains("composer:unavailable")))
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [owner], on: [app, status]), .completed)
        guard status.exists, status.label.contains("composer:ready") else {
            XCTFail("The continuous fixture did not restore a composer owner")
            return nil
        }
        return status.label.split(separator: " ").first { $0.hasPrefix("owner:") }.map(String.init)
    }

    /// The stock History action dismisses the keyboard while preserving the draft in its owner.
    private func returnFromHistory(in app: XCUIApplication) throws {
        let history = app.buttons.matching(identifier: "conversation-composer-history").firstMatch
        let keyboard = app.keyboards.firstMatch
        let actionReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            history.exists && history.isEnabled && history.isHittable && app.frame.contains(history.frame) &&
                (!keyboard.exists || history.frame.maxY <= keyboard.frame.minY + 1)
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [actionReady], on: [history, keyboard]), .completed)
        history.tap()
        let page = UITestConditions.element(app, "conversation-read-only-transcript")
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in page.exists && !keyboard.exists }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [settled], on: [page, keyboard]), .completed)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        let returned = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !page.exists && !keyboard.exists }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [returned], on: [page, keyboard]), .completed)
    }

    private func send(_ app: XCUIApplication, question: String = "Synthetic retention question", closeKeyboardForTimestamp: Bool = false) throws -> Bool {
        guard let originalOwner = composerOwner(in: app) else { return false }
        let input = UITestConditions.element(app, "rag-conversation-input")
        XCTAssertTrue(UITestConditions.exists(input) && input.isHittable)
        input.tap()
        // A focused editor may still be moving while the native keyboard is appearing.
        ConversationComposerDockUITestConditions.waitForVisibleKeyboard(in: app)
        input.typeText(question)
        if closeKeyboardForTimestamp {
            guard input.value as? String == question else {
                XCTFail("The draft was missing before opening History")
                return false
            }
            try returnFromHistory(in: app)
            guard composerOwner(in: app) == originalOwner else {
                XCTFail("Returning from History changed the owner of the entered draft")
                return false
            }
        }
        let send = app.buttons.matching(identifier: "rag-conversation-send").firstMatch
        guard input.value as? String == question, send.exists else {
            XCTFail("The entered draft or native Send action was missing")
            return false
        }
        let sendFrame = send.frame
        let enabled = send.isEnabled, hittable = send.isHittable
        let keyboard = app.keyboards.firstMatch
        let keyboardFrame = keyboard.exists ? keyboard.frame : nil
        let keyboardReady = closeKeyboardForTimestamp ? keyboardFrame == nil : keyboardFrame.map { sendFrame.maxY <= $0.minY + 1 } == true
        guard enabled, hittable, sendFrame.width >= 44, sendFrame.height >= 44,
              app.frame.contains(sendFrame), keyboardReady
        else {
            XCTFail("Send enabled=\(enabled) hittable=\(hittable) frame=\(sendFrame) keyboard=\(String(describing: keyboardFrame)). \(app.debugDescription)")
            return false
        }
        send.tap()
        let partial = app.staticTexts["Synthetic partial response"]
        let error = UITestConditions.element(app, "rag-conversation-error")
        // A terminal error prevents a preview from appearing for this request.
        let outcome = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in partial.exists || error.exists || app.state == .notRunning }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [outcome], on: [partial, error, app]), .completed)
        guard app.state != .notRunning else {
            XCTFail("Application terminated before the synthetic preview")
            return false
        }
        guard !error.exists else {
            let status = app.staticTexts["retention-probe-status"]
            XCTFail("Synthetic request failed before preview; \(status.exists ? status.label : "stage unavailable")")
            return false
        }
        XCTAssertTrue(UITestConditions.exists(partial))
        let stop = app.buttons.matching(identifier: "rag-conversation-cancel").firstMatch
        XCTAssertTrue(stop.exists && stop.isEnabled, "The real composer must expose an active response")
        return true
    }
}
