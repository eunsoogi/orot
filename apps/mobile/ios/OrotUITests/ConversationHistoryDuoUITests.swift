import XCTest

/// Verifies saved-result routes and the prepared visit on the Duo layout.
final class ConversationHistoryDuoUITests: OrotFailFastTestCase {
    /// Opens an earlier saved possibility and visit questions from Records, uses the possibility's actions, and returns.
    @MainActor
    func testSavedOutputActionsOpenAndReturnFromHistory() throws {
        UITestConditions.waitLimit = .seconds(90)
        defer { UITestConditions.waitLimit = nil }
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "ai-feature-visit-questions",
            "-OROT_ROUTES_GENERATED_RECORDS", "synthetic", "-OROT_ROUTES_FIXTURE_SESSION", UUID().uuidString,
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        try RoutesAppearanceUITestConditions.prepare(app) // A fresh install still shows first-run onboarding.

        // Conversation History shows the read-only transcript; Records lists the saved results.
        openHistory(app)
        NavigationUITestConditions.route(app, markers: ["conversation-read-only-transcript"])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let open = app.buttons["records-open-generated-reports"]
        XCTAssertTrue(UITestConditions.exists(open) && open.label.contains("대화에서 생성한 자료"), app.debugDescription)
        try GeneratedRecordsRoutesUITestConditions.tap(open, in: app)
        NavigationUITestConditions.route(app, markers: ["generated-report-browser"])

        let page = node(app, "navigation-route-scroll")
        let title = node(app, "generated-reports-title")
        let rows = node(app, "generated-report-rows")
        XCTAssertTrue(UITestConditions.exists(title) && title.isHittable && UITestConditions.exists(rows), app.debugDescription)
        XCTAssertEqual(title.label, "대화에서 생성한 자료")
        XCTAssertLessThan(title.frame.minY, rows.frame.minY)
        let results = [
            ("summary:synthetic-routes-possibilities", "질병 가능성", "generated-report-paragraph-", "합성 기록에서 살펴볼 가능성이에요."),
            ("visit:synthetic-routes-appointment", "진료 질문", "next-visit-saved-question-text-", "합성 건강 기록을 진료에서 확인할까요?"),
        ]
        for (key, name, textPrefix, text) in results {
            let row = app.buttons["generated-report-\(key)"]
            XCTAssertTrue(UITestConditions.exists(row), app.debugDescription)
            XCTAssertLessThanOrEqual(title.frame.maxY, row.frame.minY)
            XCTAssertNotNil(FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll"))
            XCTAssertTrue(row.isHittable && row.isEnabled, app.debugDescription)
            XCTAssertGreaterThanOrEqual(min(row.frame.width, row.frame.height), 44)
            XCTAssertTrue(row.label.contains(name), row.debugDescription)
            XCTAssertTrue(page.frame.contains(row.frame), "Row \(row.frame), page \(page.frame)")
            row.tap()
            NavigationUITestConditions.route(app, markers: ["generated-report-detail"])
            let saved = app.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", textPrefix, text)).firstMatch
            XCTAssertTrue(UITestConditions.exists(saved), app.debugDescription)
            try RoutesVisibleContentUITestConditions.prose(saved, expected: text, in: app)
            GeneratedRecordsRoutesUITestConditions.assertReadOnly(app)
            if name == "질병 가능성" {
                try GeneratedRecordsRoutesUITestConditions.bookmarkPossibility(app)
            }
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            NavigationUITestConditions.route(app, markers: ["generated-report-browser"])
            XCTAssertFalse(node(app, "generated-report-detail").exists)
        }
        // Reopening proves that keeping and returning left the saved result in place; then delete only that result.
        let possibility = app.buttons["generated-report-\(results[0].0)"]
        try GeneratedRecordsRoutesUITestConditions.openAndDelete(possibility, in: app)
        XCTAssertTrue(UITestConditions.exists(app.buttons["generated-report-\(results[1].0)"]))
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-title"])
        try NavigationUITestConditions.openOverviewConversation(app)
    }

    /// Overview shows this composer without a transcript, so measure the control only against its dock.
    @MainActor
    private func openHistory(_ app: XCUIApplication) {
        let history = node(app, "conversation-composer-history")
        let dock = node(app, "rag-conversation-composer")
        XCTAssertTrue(UITestConditions.exists(history) && UITestConditions.exists(dock), app.debugDescription)
        XCTAssertTrue(history.isEnabled && history.isHittable, history.debugDescription)
        XCTAssertTrue(dock.frame.contains(history.frame), "Control: \(history.frame), dock: \(dock.frame)")
        XCTAssertEqual(history.label, "대화 목록")
        XCTAssertGreaterThanOrEqual(min(history.frame.width, history.frame.height), 44)
        history.tap()
    }

    /// Observe actual compositor pixels, not just AX frames, on the measured split host.
    @MainActor
    func testPreparedVisitKeepsRenderedOutgoingTextInsideItsBubble() throws {
        let app = XCUIApplication()
        let original = XCUIDevice.shared.orientation
        XCUIDevice.shared.orientation = .landscapeLeft
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "conversation-visual",
            "-OROT_TEST_CONVERSATION_VISIT_PREPARATION", "YES",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        defer {
            UITestConditions.terminateStandaloneApp(app)
            XCUIDevice.shared.orientation = original
        }

        let activity = node(app, "conversation-activity-pane")
        let transcript = node(app, "conversation-transcript-pane")
        let prepare = app.buttons.matching(identifier: "conversation-visit-prepare").firstMatch
        XCTAssertTrue(UITestConditions.exists(transcript))
        XCTAssertTrue(UITestConditions.exists(activity) && activity.frame.width > 0, "An ordinary landscape layout is not a Duo split")
        XCTAssertLessThanOrEqual(activity.frame.maxX, transcript.frame.minX + 1)
        XCTAssertTrue(UITestConditions.exists(prepare) && prepare.isHittable)
        prepare.tap()

        let review = node(app, "inline-visit-review")
        let shell = node(app, "conversation-user-message")
        let text = shell.staticTexts.firstMatch
        XCTAssertTrue(UITestConditions.exists(review))
        XCTAssertTrue(UITestConditions.exists(text))
        let expected = UITestConditions.text(text)
        XCTAssertFalse(expected.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

        // Sample both stages before asserting, so a detached first paint still
        // records what the same text and host did after foregrounding.
        let first = (shell.frame, transcript.frame, RenderedTextUITestConditions.sample(text, in: app))
        XCUIDevice.shared.press(.home)
        let backgrounded = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [backgrounded], on: [app]), .completed)
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        XCTAssertTrue(UITestConditions.exists(text))
        let returned = (shell.frame, transcript.frame, RenderedTextUITestConditions.sample(text, in: app))
        func assertPaint(_ stage: String, _ frames: (CGRect, CGRect, RenderedTextUITestConditions.Sample)) throws {
            let (shellFrame, transcriptFrame, glyph) = frames
            let bounds = shellFrame.insetBy(dx: 1, dy: 1)
            try RenderedTextUITestConditions.verify(glyph, equals: expected, attachmentName: stage, testCase: self)
            XCTAssertTrue(bounds.contains(glyph.frame), "\(stage): glyph frame \(glyph.frame), bubble frame \(bounds)")
            XCTAssertTrue(transcriptFrame.contains(bounds), "\(stage): bubble must remain inside its transcript lane")
        }
        // Keep the post-return image even if the initial OCR or geometry fails.
        let returnAttachment = XCTAttachment(screenshot: returned.2.screenshot)
        returnAttachment.name = "bubble-after-foreground"
        returnAttachment.lifetime = .keepAlways
        add(returnAttachment)
        try assertPaint("bubble-first-native-paint", first)
        try assertPaint("bubble-after-foreground-verified", returned)

        // Test the existing native gesture independently of the initial-paint assertions.
        shell.press(forDuration: 1)
        let copy = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "복사")).firstMatch
        XCTAssertTrue(UITestConditions.exists(copy))
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        UITestConditions.element(app, identifier)
    }
}
