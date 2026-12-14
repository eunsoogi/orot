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
            let back = app.buttons["generated-report-back"]
            XCTAssertEqual(back.label, "목록으로")
            try tap(back, in: app, towardTop: true)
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
        try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])
        XCTAssertFalse(UITestConditions.element(app, "rag-conversation-sessions-toggle").exists)
    }

    private static func assertHealthSummaryText(_ expectedBody: String, in app: XCUIApplication) throws {
        let detail = UITestConditions.element(app, "generated-material-detail")
        XCTAssertTrue(UITestConditions.exists(detail), app.debugDescription)
        let title = detail.staticTexts.matching(NSPredicate(format: "label == %@", "내 건강 정보 요약")).firstMatch
        try RoutesVisibleContentUITestConditions.prose(title, expected: "내 건강 정보 요약", in: app)
        let content = detail.descendants(matching: .any).matching(identifier: "generated-report-detail").firstMatch
        let heading = content.staticTexts.matching(NSPredicate(format: "label == %@", "합성 건강 요약")).firstMatch
        try RoutesVisibleContentUITestConditions.prose(heading, expected: "합성 건강 요약", in: app)
        // Health Summary uses real section text, not generic report paragraph IDs.
        let body = content.staticTexts.matching(NSPredicate(format: "label == %@", expectedBody)).firstMatch
        try RoutesVisibleContentUITestConditions.prose(body, expected: expectedBody, in: app)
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
