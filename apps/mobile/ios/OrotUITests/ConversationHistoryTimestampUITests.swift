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
            (name: "older-question", body: "Older saved question", expected: "Jan 2, 2035", receipt: true),
            (name: "older-answer", body: "Older saved answer", expected: "Jan 3, 2035", receipt: false),
            (name: "recent-question", body: "Recent saved question", expected: "9:15 AM", receipt: true),
            (name: "recent-answer", body: "Recent saved answer", expected: "9:25 AM", receipt: false),
        ]
        let bodies = fixtures.map(\.body)
        let observations = try fixtures.map { fixture in
            try verifyTimestamp(app, transcript: transcript, name: fixture.name, body: fixture.body, bodies: bodies, expected: fixture.expected, receipt: fixture.receipt)
        }
        // Report AX value and label independently of OCR. This test does not sample synthesized audio.
        let data = try JSONSerialization.data(withJSONObject: observations, options: [.sortedKeys])
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "saved-history-timestamp-accessibility"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func verifyTimestamp(_ app: XCUIApplication, transcript: XCUIElement, name: String, body: String, bodies: [String], expected: String, receipt: Bool) throws -> [String: Any] {
        let identifier = receipt ? "conversation-message-receipt" : "conversation-answer-timestamp"
        let spoken = receipt ? "질문 제출 시각 \(expected) · 보냄 \(expected)" : expected
        let visible = receipt ? "\(expected) · 보냄" : expected
        let timestampIdentifiers = ["conversation-message-receipt", "conversation-answer-timestamp"]
        // iOS flattens reading rows in AX order. The next message body bounds the current message's timestamp.
        let membership = NSPredicate(format: "label IN %@ OR identifier IN %@", bodies, timestampIdentifiers)
        let elements = transcript.staticTexts.matching(membership).allElementsBoundByAccessibilityElement
        let snapshots = try elements.map { try $0.snapshot() }
        let indices = timestampIndices(in: snapshots.map { ($0.label, $0.identifier) }, body: body, bodies: bodies, identifiers: timestampIdentifiers)
        XCTAssertEqual(indices.count, 1, body)
        let index = try XCTUnwrap(indices.first, body)
        XCTAssertEqual(snapshots[index].identifier, identifier, body)
        let element = elements[index]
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
            ocrAlternative: receipt ? "\(expected) • 보냄" : nil,
            attachmentName: "saved-history-\(name)-timestamp",
            testCase: self,
        )
        return ["fixture": name, "label": label, "value": value as Any? ?? NSNull()]
    }

    private func timestampIndices(in entries: [(label: String, identifier: String)], body: String, bodies: [String], identifiers: [String]) -> [Int] {
        guard let start = entries.firstIndex(where: { $0.label == body }) else { return [] }
        let contents = entries.indices.dropFirst(start + 1).prefix { index in
            entries[index].label == body || !bodies.contains(entries[index].label)
        }
        return contents.filter { identifiers.contains(entries[$0].identifier) }
    }

    private func words(_ text: String) -> [Substring] {
        text.split(whereSeparator: \.isWhitespace)
    }
}
