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
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let input = UITestConditions.element(app, "rag-conversation-input")
        let send = app.buttons.matching(identifier: "rag-conversation-send").firstMatch
        XCTAssertTrue(UITestConditions.exists(input) && input.isHittable)
        input.tap()
        input.typeText("a2ui-probe")
        XCTAssertTrue(send.isHittable)
        send.tap()
        let first = app.staticTexts["합성 첫 번째 문장"]
        let second = app.staticTexts["합성 두 번째 문장"]
        XCTAssertTrue(UITestConditions.exists(first) && first.isHittable)
        XCTAssertTrue(UITestConditions.exists(second) && second.isHittable)
        XCTAssertLessThan(first.frame.minY, second.frame.minY)
        try voiceOver.assertSpeech(from: first, expected: "합성 첫 번째 문장", forbiddenTerms: ["A2UI"], phase: "a2ui-first", testCase: self)
        try voiceOver.assertSpeech(from: second, expected: "합성 두 번째 문장", forbiddenTerms: ["A2UI"], phase: "a2ui-second", testCase: self)
    }
}
