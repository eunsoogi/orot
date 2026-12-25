import XCTest

/// Observes how the current entry restores a saved conversation, with a local synthetic sender.
@MainActor
enum ConversationHistoryUITestConditions {
    /// Time the existing cold launch from XCTest. The first positive sample bounds usability from above.
    static func launchRestoredAnswer(_ app: XCUIApplication, measureColdUsability: Bool, testCase: XCTestCase) throws -> XCUIElement {
        let launchRequestedAt = ProcessInfo.processInfo.systemUptime
        app.launch()
        let launchReturnedAt = ProcessInfo.processInfo.systemUptime
        // Use the semantic answer container rather than its equally labelled nested text span.
        let answer = app.staticTexts.matching(NSPredicate(format: "identifier == %@ AND label == %@", "rag-conversation-answer-body", "Synthetic committed response")).firstMatch
        guard measureColdUsability else {
            XCTAssertTrue(UITestConditions.exists(answer), "The current entry must restore without manual session selection")
            return answer
        }
        let viewport = UITestConditions.element(app, "rag-conversation-history")
        let composer = UITestConditions.element(app, "rag-conversation-input")
        let window = app.windows.firstMatch
        var sample: [String: Any]?
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            if app.state == .notRunning {
                return true
            }
            let sampledFrom = ProcessInfo.processInfo.systemUptime
            guard app.state == .runningForeground, window.exists, viewport.exists, answer.exists,
                  composer.exists, composer.isEnabled, composer.isHittable else { return false }
            let windowFrame = window.frame
            let visible = viewport.frame.intersection(windowFrame)
            let row = answer.frame
            let input = composer.frame
            guard !row.isEmpty, !visible.isEmpty, visible.contains(row),
                  !input.isEmpty, windowFrame.contains(input) else { return false }
            let sampledThrough = ProcessInfo.processInfo.systemUptime
            sample = [
                "sampleStartedUptimeSeconds": sampledFrom, "sampleEndedUptimeSeconds": sampledThrough,
                "elapsedUpperBoundMilliseconds": (sampledThrough - launchRequestedAt) * 1000,
                "viewport": ViewportObservation.rect(visible), "answer": ViewportObservation.rect(row),
                "composer": ViewportObservation.rect(input),
            ]
            return true
        }, object: nil)
        let result = UITestConditions.wait(for: [ready], on: [app, window, viewport, answer, composer])
        let data = try JSONSerialization.data(withJSONObject: [
            "launchRequestedUptimeSeconds": launchRequestedAt, "launchReturnedUptimeSeconds": launchReturnedAt,
            "firstUsableSample": sample.map { $0 as Any } ?? NSNull(),
        ], options: .sortedKeys)
        let receipt = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        receipt.name = "cold-restore-first-usable-observation"
        receipt.lifetime = .keepAlways
        testCase.add(receipt)
        XCTAssertEqual(result, .completed)
        XCTAssertNotNil(sample, "The restored answer and hittable composer must be observed in the same sample")
        return answer
    }
}
