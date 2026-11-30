import XCTest

/// Exercises only the completed local synthetic reply on the real native surface.
@MainActor
final class ConversationA2UIAccessibilityUITests: OrotFailFastTestCase {
    func testCompletedReplyLargeTextAndVoiceOver() throws {
        guard #available(iOS 27.0, *) else {
            XCTFail("The VoiceOver speech service requires iOS 27")
            return
        }
        let voiceOver = VoiceOverTestSession()
        voiceOver.registerRestoration(in: self)
        try voiceOver.prepareForStandardInteraction()
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "conversation-visual",
            "-OROT_TEST_CONVERSATION_A2UI", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        // The seed exercises completed-turn publication independently of the keyboard journey.
        let bubbles = app.descendants(matching: .any).matching(identifier: "conversation-assistant-message")
        XCTAssertTrue(UITestConditions.exists(bubbles.firstMatch))
        XCTAssertEqual(bubbles.count, 1)
        // Text labels have no native identifier, so bind ownership to the unique history and bubble markers.
        let required = ["rag-conversation-history", "conversation-assistant-message"]
        func owningWindow() -> XCUIElement? {
            do {
                return try FormWindowOwnership.resolveStage(app, observed: nil, required: required)
            } catch {
                XCTFail("The conversation window is missing or ambiguous: \(error)")
                return nil
            }
        }
        let owner = try XCTUnwrap(owningWindow())
        let bubble = owner.descendants(matching: .any).matching(identifier: "conversation-assistant-message").firstMatch
        let history = owner.descendants(matching: .any).matching(identifier: "rag-conversation-history").firstMatch
        let firstMatches = bubble.staticTexts.matching(identifier: "합성 첫 번째 문장")
        let secondMatches = bubble.staticTexts.matching(identifier: "합성 두 번째 문장")
        let first = firstMatches.firstMatch
        let second = secondMatches.firstMatch
        XCTAssertTrue(UITestConditions.exists(first))
        XCTAssertTrue(UITestConditions.exists(second))
        // XCTest exposes React Native text as an outer element with an identically labelled child.
        // Check that structure explicitly, then use VoiceOver traversal to detect duplicate spoken stops.
        XCTAssertEqual(firstMatches.count, 2)
        XCTAssertEqual(secondMatches.count, 2)
        XCTAssertEqual(first.staticTexts.matching(identifier: "합성 첫 번째 문장").count, 1)
        XCTAssertEqual(second.staticTexts.matching(identifier: "합성 두 번째 문장").count, 1)
        let questions = owner.descendants(matching: .any).matching(identifier: "conversation-user-message")
        XCTAssertEqual(questions.count, 1)
        let question = questions.firstMatch.staticTexts.matching(identifier: "a2ui-probe").firstMatch
        let receipt = owner.descendants(matching: .any).matching(identifier: "conversation-message-receipt").firstMatch
        let composer = owner.descendants(matching: .any).matching(identifier: "conversation-floating-composer-overlay").firstMatch
        XCTAssertTrue(UITestConditions.exists(question) && UITestConditions.exists(receipt) && UITestConditions.exists(composer))
        XCTAssertTrue(receipt.label.contains("질문 제출 시각"))
        // The transcript's AX frame extends behind the floating composer. Require each spoken
        // target to fit above the observed overlay, not merely inside the larger scroll frame.
        func assertVisible(_ element: XCUIElement) {
            XCTAssertTrue(element.exists && element.isHittable, element.debugDescription)
            let visible = history.frame.intersection(owner.frame)
            let frame = element.frame
            XCTAssertTrue(visible.contains(frame), "Target outside transcript viewport: \(frame), \(visible)")
            XCTAssertLessThanOrEqual(frame.maxY, composer.frame.minY, "Target overlaps composer: \(frame), \(composer.frame)")
        }
        assertVisible(question)
        XCTAssertLessThan(first.frame.minY, second.frame.minY)
        // Enter from the real preceding user turn, then inspect every spoken stop through the reply.
        try voiceOver.assertSpeech(from: question, expected: "a2ui-probe", forbiddenTerms: [], phase: "a2ui-question", testCase: self)
        let service = XCUIDevice.shared.voiceOverService
        assertVoiceOverSpeechOutput(try service.moveForward(), expected: receipt.label, phase: "a2ui-receipt", testCase: self)
        assertVoiceOverSpeechOutput(try service.moveForward(), expected: "합성 첫 번째 문장", phase: "a2ui-first", testCase: self)
        assertVisible(first)
        assertVoiceOverSpeechOutput(try service.moveForward(), expected: "합성 두 번째 문장", phase: "a2ui-second", testCase: self)
        assertVisible(second)
    }
}
