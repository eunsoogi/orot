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
        FormUITestConditions.reveal(first, in: app, scroll: history, keyboardMayBeVisible: false, windowResolver: owningWindow)
        XCTAssertTrue(first.isHittable)
        FormUITestConditions.reveal(second, in: app, scroll: history, keyboardMayBeVisible: false, windowResolver: owningWindow)
        XCTAssertTrue(second.isHittable)
        XCTAssertLessThan(first.frame.minY, second.frame.minY)
        FormUITestConditions.reveal(first, in: app, scroll: history, keyboardMayBeVisible: false, windowResolver: owningWindow)
        try voiceOver.assertSpeech(from: first, expected: "합성 첫 번째 문장", forbiddenTerms: ["A2UI"], phase: "a2ui-first", testCase: self)
        let next = try XCUIDevice.shared.voiceOverService.moveForward()
        assertVoiceOverSpeechOutput(next, expected: "합성 두 번째 문장", phase: "a2ui-next", testCase: self)
    }
}
