import XCTest

/// Exercises current Records and Overview with committed synthetic artifacts.
/// The old conversation-list UI must stay absent; all reads use production owners.
@MainActor
enum GeneratedRecordsRoutesUITestConditions {
    static func inspect(_ app: XCUIApplication, suffix: String, testCase: XCTestCase) throws {
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let browser = UITestConditions.element(app, "generated-report-browser")
        XCTAssertFalse(UITestConditions.element(app, "records-recent-view-all").exists)
        XCTAssertFalse(browser.exists)
        XCTAssertFalse(UITestConditions.element(app, "saved-memory-browser").exists)
        // Reveal the static landing row, then sample the existing protected native destination.
        let open = app.buttons["records-open-generated-reports"]
        XCTAssertTrue(open.label.contains("대화에서 생성한 자료"))
        try tap(open, in: app)
        NavigationUITestConditions.route(app, markers: ["generated-report-browser"])
        let reports = [
            ("summary:synthetic-routes-possibilities", "합성 기록에서 살펴볼 가능성이에요."),
            ("summary:synthetic-routes-health-summary", "합성 건강 정보 요약이에요."),
            ("summary:synthetic-routes-daily-report", "합성 오늘의 보고서예요."),
            ("visit:synthetic-routes-appointment", "합성 건강 기록을 진료에서 확인할까요?"),
        ]
        for (key, text) in reports {
            let row = app.buttons["generated-report-\(key)"]
            XCTAssertTrue(UITestConditions.exists(row), app.debugDescription)
            try tap(row, in: app)
            XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "generated-report-detail")))
            if key == "summary:synthetic-routes-health-summary" {
                try assertHealthSummaryText(text, in: app)
            } else {
                // Match the rendered wording so the read-only template and owning window are both checked.
                let textPrefix = key.hasPrefix("visit:") ? "next-visit-saved-question-text-" : "generated-report-paragraph-"
                let prose = app.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", textPrefix, text)).firstMatch
                XCTAssertTrue(UITestConditions.exists(prose), app.debugDescription)
                try RoutesVisibleContentUITestConditions.prose(prose, expected: text, in: app)
            }
            assertReadOnly(app)
            _ = try NavigationUITestConditions.navigationAction(app, "navigation-back")
            RecordingFixtureUITestConditions.capture(app, "records-\(key.replacingOccurrences(of: ":", with: "-"))-\(suffix)", testCase: testCase)
            // The detail is its own native route without an in-list Back; return through the route Back.
            XCTAssertFalse(app.buttons["generated-report-back"].exists, app.debugDescription)
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            NavigationUITestConditions.route(app, markers: ["generated-report-browser"])
            XCTAssertFalse(UITestConditions.element(app, "generated-report-detail").exists)
            XCTAssertTrue(UITestConditions.exists(row))
        }
        RecordingFixtureUITestConditions.capture(app, "records-report-list-\(suffix)", testCase: testCase)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-title"])
        XCTAssertTrue(UITestConditions.exists(open))
        XCTAssertFalse(browser.exists)
        let records = try NavigationUITestConditions.navigationAction(app, "navigation-tab-records").control
        XCTAssertTrue(records.isSelected)
        // The saved scroll offset can leave the title above the viewport at XXXL.
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title", "overview-next-appointment-clinic"])
        try revealOverviewTitle(app)
        XCTAssertFalse(UITestConditions.element(app, "overview-quick-actions").exists, app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "overview-prepare-visit").exists, app.debugDescription)
        for label in ["진료 준비하기", "최근 건강 기록 보기", "건강 질문하기"] {
            XCTAssertFalse(app.buttons[label].exists, app.debugDescription)
        }
        // Overview is the single Conversation home (#2752); the standalone conversation tab no longer exists.
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").exists, app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "rag-conversation-sessions-toggle").exists)
    }

    /// Same contract as SavedHealthSummaryPresentation.sqlite.test.tsx: the title belongs to
    /// `generated-material-detail`, the section heading and body belong to `generated-report-detail`,
    /// and the body uses its real section text without `generated-report-paragraph-*` identifiers.
    /// The native accessibility tree flattens both React views into siblings of their texts, so
    /// ownership is the measured frame containment of one observation, not XCUI descendant queries.
    private static func assertHealthSummaryText(_ expectedBody: String, in app: XCUIApplication) throws {
        let detail = UITestConditions.element(app, "generated-material-detail")
        let content = UITestConditions.element(app, "generated-report-detail")
        XCTAssertTrue(UITestConditions.exists(detail), app.debugDescription)
        XCTAssertTrue(UITestConditions.exists(content), app.debugDescription)
        let title = app.staticTexts.matching(NSPredicate(format: "identifier == %@ AND label == %@", "generated-material-detail-title", "건강 기록 요약")).firstMatch
        let heading = app.staticTexts.matching(NSPredicate(format: "label == %@", "합성 건강 요약"))
        let body = app.staticTexts.matching(NSPredicate(format: "label == %@", expectedBody))
        for text in [title, heading.firstMatch, body.firstMatch] {
            XCTAssertTrue(UITestConditions.exists(text), app.debugDescription)
        }
        // Read every frame in one pass before any scrolling so the containment comparison is coherent.
        let detailFrame = detail.frame.insetBy(dx: -0.5, dy: -0.5)
        let measuredContent = content.frame
        let contentFrame = measuredContent.insetBy(dx: -0.5, dy: -0.5)
        let titleFrame = title.frame
        let sectionFrames = (heading.allElementsBoundByIndex + body.allElementsBoundByIndex).filter(\.exists).map(\.frame)
        let paragraphs = app.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH %@", "generated-report-paragraph-")).allElementsBoundByIndex
        let paragraphFrames = paragraphs.filter(\.exists).map(\.frame)
        XCTAssertFalse(measuredContent.isEmpty, app.debugDescription)
        XCTAssertTrue(detailFrame.contains(measuredContent), app.debugDescription)
        XCTAssertTrue(detailFrame.contains(titleFrame), app.debugDescription)
        XCTAssertFalse(contentFrame.contains(titleFrame), app.debugDescription)
        XCTAssertFalse(sectionFrames.isEmpty, app.debugDescription)
        for frame in sectionFrames {
            XCTAssertFalse(frame.isEmpty, app.debugDescription)
            XCTAssertTrue(contentFrame.contains(frame), app.debugDescription)
        }
        XCTAssertTrue(paragraphFrames.allSatisfy { !detailFrame.intersects($0) }, app.debugDescription)
        try RoutesVisibleContentUITestConditions.prose(title, expected: "건강 기록 요약", in: app)
        try RoutesVisibleContentUITestConditions.prose(heading.firstMatch, expected: "합성 건강 요약", in: app)
        try RoutesVisibleContentUITestConditions.prose(body.firstMatch, expected: expectedBody, in: app)
    }

    private static func revealOverviewTitle(_ app: XCUIApplication) throws {
        let selected = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").control
        XCTAssertTrue(selected.isSelected)
        let title = UITestConditions.element(app, "overview-title")
        _ = try XCTUnwrap(FormUITestConditions.reveal(title, in: app, scrollID: "navigation-route-scroll", towardTop: true))
        NavigationUITestConditions.route(app, markers: ["overview-title"])
    }

    private static func tap(_ target: XCUIElement, in app: XCUIApplication, towardTop: Bool = false) throws {
        _ = try XCTUnwrap(FormUITestConditions.reveal(target, in: app, scrollID: "navigation-route-scroll", towardTop: towardTop))
        XCTAssertTrue(target.isHittable && target.isEnabled)
        target.tap()
    }

    private static func assertReadOnly(_ app: XCUIApplication) {
        for id in ["disease-hypotheses-generate", "next-visit-generate", "inference-disclosure-sheet"] {
            XCTAssertFalse(UITestConditions.element(app, id).exists, app.debugDescription)
        }
    }
}
