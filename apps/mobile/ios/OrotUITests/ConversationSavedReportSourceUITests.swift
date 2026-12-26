import XCTest

/// Drive the real restored Conversation pill and native sheet with only the evidence latency controlled.
@MainActor
final class ConversationSavedReportSourceUITests: OrotFailFastTestCase {
    func testSavedReportSourceSheetPresentsBeforeReadingAndDismissesWhileLoading() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "conversation-saved-report-sheet",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        let status = app.staticTexts["saved-report-source-fixture-status"]
        XCTAssertTrue(UITestConditions.exists(status))
        let pills = app.buttons.matching(NSPredicate(format: "identifier ENDSWITH %@", "-report-sources"))
        let pill = pills.element
        XCTAssertTrue(FixtureSetupUITestConditions.appears(pill, in: app), status.label)
        XCTAssertEqual(pills.count, 1)
        let prefix = pill.identifier.dropLast("-sources".count)
        let source = app.buttons["\(prefix)-individual-member-0"]
        let heading = app.staticTexts["ai-feature-source-heading"]
        let loading = app.staticTexts["ai-feature-source-loading"]
        let close = app.buttons["conversation-personal-source-close"]

        XCTAssertNotNil(FormUITestConditions.reveal(pill, in: app, scrollID: "rag-conversation-history"))
        XCTAssertTrue(pill.isHittable)
        let tapStarted = ProcessInfo.processInfo.systemUptime
        pill.tap()
        XCTAssertTrue(UITestConditions.exists(loading))
        let loadingObserved = ProcessInfo.processInfo.systemUptime
        // Loading can be visible before the synthetic read has registered its abort listener.
        let held = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == true"),
            object: app.staticTexts["saved-report-source-held-read"],
        )
        XCTAssertEqual(UITestConditions.wait(for: [held], on: [app.staticTexts["saved-report-source-held-read"]]), .completed)
        XCTAssertTrue(heading.exists && loading.exists && close.isHittable)
        XCTAssertFalse(source.exists)
        close.tap()
        let cancelled = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label == %@", "cancelled after held read"),
            object: status,
        )
        XCTAssertEqual(UITestConditions.wait(for: [cancelled], on: [status]), .completed)
        XCTAssertTrue(pill.isHittable)
        XCTAssertFalse(heading.exists || loading.exists || source.exists)

        let reopenStarted = ProcessInfo.processInfo.systemUptime
        pill.tap()
        XCTAssertTrue(UITestConditions.exists(loading))
        let reopenedLoadingObserved = ProcessInfo.processInfo.systemUptime
        XCTAssertFalse(source.exists)
        XCTAssertTrue(UITestConditions.exists(source))
        let sourceObserved = ProcessInfo.processInfo.systemUptime
        XCTAssertTrue(source.isHittable && heading.exists)
        XCTAssertFalse(loading.exists)
        XCTAssertTrue(close.isHittable)
        close.tap()

        // This monotonic runner observation includes XCTest delivery and accessibility sampling overhead.
        let timing: [String: Double] = [
            "firstTapToLoadingAXMs": (loadingObserved - tapStarted) * 1000,
            "reopenTapToLoadingAXMs": (reopenedLoadingObserved - reopenStarted) * 1000,
            "reopenLoadingAXToAuthorizedSourceAXMs": (sourceObserved - reopenedLoadingObserved) * 1000,
            "injectedReopenReadHoldMs": 3000,
        ]
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: timing), uniformTypeIdentifier: "public.json")
        attachment.name = "saved-report-source-sheet-timing"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
