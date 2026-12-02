import XCTest

/// Open the production History route against two synthetic rows written into the real archive.
@MainActor
final class ConversationSavedA2UIUITests: OrotFailFastTestCase {
    func testSavedPreviewIsReadOnlyAndLegacyActionFallsBackToFullText() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "conversation-saved-a2ui", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        let receipt = app.staticTexts["saved-layout-fixture-receipt"]
        XCTAssertTrue(UITestConditions.exists(receipt))
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "rag-conversation-screen")), receipt.label)
        let historyAction = app.buttons["conversation-composer-history"]
        XCTAssertTrue(UITestConditions.exists(historyAction) && historyAction.isHittable)
        historyAction.tap()
        NavigationUITestConditions.route(app, markers: ["conversation-read-only-transcript"])

        let route = UITestConditions.element(app, "conversation-read-only-transcript")
        let history = route.descendants(matching: .any).matching(identifier: "rag-conversation-history").firstMatch
        XCTAssertTrue(UITestConditions.exists(history))
        XCTAssertFalse(route.descendants(matching: .any).matching(identifier: "rag-conversation-input").firstMatch.exists)
        let layouts = history.descendants(matching: .any).matching(identifier: "conversation-a2ui-column")
        let layout = layouts.element
        XCTAssertTrue(UITestConditions.exists(layout))
        XCTAssertEqual(layouts.count, 1)
        let first = layout.staticTexts["Synthetic first paragraph."]
        let second = layout.staticTexts["Synthetic second paragraph."]
        XCTAssertTrue(UITestConditions.exists(first) && UITestConditions.exists(second))
        // Screen coordinates are comparable only after revealing the whole column in one viewport.
        let columnFrame = try XCTUnwrap(FormUITestConditions.reveal(layout, in: app, scroll: history, towardTop: true, requireHittable: false))
        let firstFrame = first.frame
        let secondFrame = second.frame
        XCTAssertFalse(firstFrame.isEmpty || secondFrame.isEmpty)
        XCTAssertTrue(columnFrame.contains(firstFrame) && columnFrame.contains(secondFrame))
        XCTAssertLessThan(firstFrame.minY, secondFrame.minY)
        XCTAssertEqual(layout.buttons.count, 0)
        XCTAssertEqual(layout.links.count, 0)

        let fallbackText = "Original synthetic opening.\n\nOriginal synthetic ending."
        let fallback = history.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Original synthetic opening.")).element
        XCTAssertTrue(UITestConditions.exists(fallback))
        XCTAssertEqual(fallback.label.split(whereSeparator: \.isWhitespace), fallbackText.split(whereSeparator: \.isWhitespace))
        XCTAssertNotNil(FormUITestConditions.reveal(fallback, in: app, scroll: history, requireHittable: false))
        XCTAssertEqual(fallback.buttons.count, 0)
        XCTAssertEqual(history.links.count, 0)
        XCTAssertFalse(history.buttons["https://example.invalid"].exists)
        // Exercise the displayed fallback, then read the app-side receipt after native idleness.
        fallback.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertEqual(receipt.label, "ready; source=0; link=0; send=0")
        let evidence = XCTAttachment(string: receipt.label)
        evidence.name = "saved-a2ui-read-only-invocations"
        evidence.lifetime = .keepAlways
        add(evidence)
    }
}
