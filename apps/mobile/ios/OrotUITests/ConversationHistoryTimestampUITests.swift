import XCTest

/// Observe the localized pixels and VoiceOver-facing properties of a read-only History transcript.
@MainActor
final class ConversationHistoryTimestampUITests: OrotFailFastTestCase {
    func testSavedHistoryShowsOnlyTimeOrDateWithMatchingAccessibilityText() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "conversation-visual",
            "-OROT_TEST_HISTORY_TIMESTAMP_LABELS", "YES",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US@calendar=gregorian",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        // This standalone fixture exposes History in the composer, outside the page-action dock.
        let history = app.buttons["conversation-composer-history"]
        XCTAssertTrue(UITestConditions.exists(history) && history.isEnabled && history.isHittable)
        history.tap()
        NavigationUITestConditions.route(app, markers: ["conversation-history-screen"])
        let session = UITestConditions.element(app, "conversation-history-session-2")
        XCTAssertTrue(UITestConditions.exists(session) && session.isHittable)
        session.tap()
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])

        let transcript = UITestConditions.element(app, "rag-conversation-history")
        let recentAnswer = app.staticTexts["Recent saved answer"]
        XCTAssertTrue(UITestConditions.exists(recentAnswer))

        let fixtures = [
            (name: "older-question", messageId: -1, body: "Older saved question", expected: "Jan 2, 2035", receipt: true),
            (name: "older-answer", messageId: -2, body: "Older saved answer", expected: "Jan 3, 2035", receipt: false),
            (name: "recent-question", messageId: -3, body: "Recent saved question", expected: "9:15 AM", receipt: true),
            (name: "recent-answer", messageId: -4, body: "Recent saved answer", expected: "9:25 AM", receipt: false),
        ]
        let observations = try fixtures.map { fixture in
            try verifyTimestamp(app, transcript: transcript, name: fixture.name, messageId: fixture.messageId, body: fixture.body, expected: fixture.expected, receipt: fixture.receipt)
        }
        // Report AX value and label independently of OCR. This test does not sample synthesized audio.
        let data = try JSONSerialization.data(withJSONObject: observations, options: [.sortedKeys])
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "saved-history-timestamp-accessibility"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func verifyTimestamp(_ app: XCUIApplication, transcript: XCUIElement, name: String, messageId: Int, body: String, expected: String, receipt: Bool) throws -> [String: Any] {
        let identifier = receipt ? "conversation-message-receipt" : "conversation-answer-timestamp"
        let spoken = receipt ? "질문 제출 시각 \(expected) 보냄 \(expected)" : expected
        let visible = receipt ? "\(expected) 보냄" : expected
        // The fixture ties this identifier to the source message independently of AX order or label.
        let matches = transcript.staticTexts.matching(identifier: "\(identifier)-\(messageId)")
        XCTAssertEqual(matches.count, 1, body)
        let element = matches.element
        let frame = try XCTUnwrap(FormUITestConditions.reveal(element, in: app, scroll: transcript, towardTop: name.hasPrefix("older-"), requireHittable: false))
        XCTAssertTrue(app.frame.intersection(transcript.frame).contains(frame))
        let snapshot = try element.snapshot()
        let label = snapshot.label
        let value = snapshot.value as? String
        XCTAssertEqual(words(label), words(spoken))
        if let value, !value.isEmpty {
            XCTAssertTrue(words(value) == words(visible) || words(value) == words(spoken), element.debugDescription)
        }
        try RenderedTextUITestConditions.verify(
            RenderedTextUITestConditions.sample(element, in: app),
            equals: visible,
            accessibleText: value.flatMap { $0.isEmpty ? nil : $0 } ?? spoken,
            ocrAlternative: nil,
            attachmentName: "saved-history-\(name)-timestamp",
            testCase: self,
        )
        return ["fixture": name, "messageId": messageId, "label": label, "value": value as Any? ?? NSNull()]
    }

    private func words(_ text: String) -> [Substring] {
        text.split(whereSeparator: \.isWhitespace)
    }
}

/// The composer is the only entry to History; retained-session checks share these steps.
extension ConversationHistoryUITestConditions {
    /// The composer owns the only History button.
    static func openHistory(_ app: XCUIApplication) {
        let history = UITestConditions.element(app, "conversation-composer-history")
        // Overview shows this composer without a transcript, so measure the control only against its dock.
        let dock = UITestConditions.element(app, "rag-conversation-composer")
        XCTAssertTrue(UITestConditions.exists(history) && UITestConditions.exists(dock), app.debugDescription)
        XCTAssertTrue(history.isEnabled && history.isHittable, history.debugDescription)
        XCTAssertTrue(dock.frame.contains(history.frame), "Control: \(history.frame), dock: \(dock.frame)")
        XCTAssertEqual(history.label, "대화 목록")
        XCTAssertGreaterThanOrEqual(min(history.frame.width, history.frame.height), 44)
        history.tap()
    }

    /// The list creates a conversation; only a wide list stays open, beside an empty preview.
    static func startNewConversation(_ app: XCUIApplication) throws {
        openHistory(app)
        let create = UITestConditions.element(app, "conversation-history-new"), preview = UITestConditions.element(app, "conversation-history-preview-empty")
        XCTAssertTrue(UITestConditions.exists(create) && create.isHittable, app.debugDescription)
        create.tap()
        let conversation = UITestConditions.element(app, "rag-conversation-screen")
        let created = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in conversation.exists || preview.exists }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [created]), .completed)
        if preview.exists {
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        }
        XCTAssertTrue(UITestConditions.exists(conversation))
    }
}
