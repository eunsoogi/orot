import XCTest

/// Exercises current Records and Overview with committed synthetic artifacts.
/// The old conversation-list UI must stay absent; all reads use production owners.
@MainActor
enum GeneratedRecordsRoutesUITestConditions {
    static func inspect(_ app: XCUIApplication, suffix: String, testCase: XCTestCase) throws {
        try NavigationUITestConditions.openTab(app, "records", markers: NavigationUITestConditions.recordsMarkers)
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
            _ = try NavigationUITestConditions.backPresentation(app)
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
        NavigationUITestConditions.route(app, markers: NavigationUITestConditions.recordsMarkers)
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
        NavigationUITestConditions.assertRetiredConversationTabAbsent(app)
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

    /// A possibility saved outside Conversation can be kept in Memory from its open detail.
    static func bookmarkPossibility(_ app: XCUIApplication) throws {
        let bookmark = app.buttons["generated-report-bookmark-original"]
        XCTAssertTrue(UITestConditions.exists(bookmark), app.debugDescription)
        XCTAssertEqual(bookmark.label, "원본 질병 가능성을 기억에 보관하기")
        XCTAssertGreaterThanOrEqual(bookmark.frame.height, 44)
        try tap(bookmark, in: app)
        let result = app.staticTexts.matching(NSPredicate(format: "label IN %@", ["보고서 링크를 기억에 보관했어요.", "원본 보고서를 확인할 수 없어요."])).firstMatch
        XCTAssertTrue(UITestConditions.exists(result), app.debugDescription)
        XCTAssertEqual(result.label, "보고서 링크를 기억에 보관했어요.")
        XCTAssertTrue(UITestConditions.element(app, "generated-report-detail").exists)
    }

    /// Cancel keeps the open detail. Confirming deletes the result and returns to the list without its row.
    static func openAndDelete(_ row: XCUIElement, in app: XCUIApplication) throws {
        try tap(row, in: app)
        NavigationUITestConditions.route(app, markers: ["generated-report-detail"])
        let confirmation = app.alerts["삭제"]
        let detail = UITestConditions.element(app, "generated-report-detail")
        for choice in ["취소", "삭제"] {
            NavigationPageActionUITestConditions.tap(app, id: "generated-material-detail-delete", label: "삭제")
            XCTAssertTrue(UITestConditions.exists(confirmation), app.debugDescription)
            confirmation.buttons[choice].tap()
            let closed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !confirmation.exists }, object: nil)
            XCTAssertEqual(UITestConditions.wait(for: [closed], on: [confirmation]), .completed)
            if choice == "취소" {
                XCTAssertTrue(detail.exists, app.debugDescription)
            }
        }
        NavigationUITestConditions.route(app, markers: ["generated-report-browser"])
        let removed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !detail.exists && !row.exists }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [removed], on: [detail, row]), .completed, app.debugDescription)
        XCTAssertFalse(app.alerts["자료를 삭제하지 못했어요."].exists)
    }

    private static func revealOverviewTitle(_ app: XCUIApplication) throws {
        let selected = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").control
        XCTAssertTrue(selected.isSelected)
        let title = UITestConditions.element(app, "overview-title")
        _ = try XCTUnwrap(FormUITestConditions.reveal(title, in: app, scrollID: "navigation-route-scroll", towardTop: true))
        NavigationUITestConditions.route(app, markers: ["overview-title"])
    }

    static func tap(_ target: XCUIElement, in app: XCUIApplication, towardTop: Bool = false) throws {
        _ = try XCTUnwrap(FormUITestConditions.reveal(target, in: app, scrollID: "navigation-route-scroll", towardTop: towardTop))
        XCTAssertTrue(target.isHittable && target.isEnabled)
        target.tap()
    }

    static func assertReadOnly(_ app: XCUIApplication) {
        for id in ["disease-hypotheses-generate", "next-visit-generate", "inference-disclosure-sheet"] {
            XCTAssertFalse(UITestConditions.element(app, id).exists, app.debugDescription)
        }
    }
}
