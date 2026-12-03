import XCTest

/// Exercises current Records and visit-day routes with committed synthetic artifacts.
/// The old conversation-list UI must stay absent; all reads use production owners.
@MainActor
enum GeneratedRecordsRoutesUITestConditions {
    static func inspect(_ app: XCUIApplication, suffix: String, testCase: XCTestCase) throws {
        let open = try openBrowser(app)
        let browser = UITestConditions.element(app, "generated-report-browser")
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
            // Match the rendered wording so the read-only template and owning window are both checked.
            let textPrefix = key.hasPrefix("visit:") ? "next-visit-saved-question-text-" : "generated-report-paragraph-"
            let prose = app.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", textPrefix, text)).firstMatch
            XCTAssertTrue(UITestConditions.exists(prose), app.debugDescription)
            try RoutesVisibleContentUITestConditions.prose(prose, expected: text, in: app)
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
        try tap(UITestConditions.element(app, "overview-prepare-visit"), in: app)
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "visit-day-questions")))
        let question = app.staticTexts["visit-day-question-synthetic-routes-question"]
        XCTAssertTrue(UITestConditions.exists(question), app.debugDescription)
        XCTAssertTrue(question.label.contains("합성 건강 기록을 진료에서 확인할까요?"))
        _ = try XCTUnwrap(FormUITestConditions.reveal(question, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(question.isHittable)
        assertReadOnly(app)
        _ = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        RecordingFixtureUITestConditions.capture(app, "visit-day-saved-questions-\(suffix)", testCase: testCase)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try revealOverviewTitle(app)
        try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])
        XCTAssertFalse(UITestConditions.element(app, "rag-conversation-sessions-toggle").exists)
    }

    static func openBrowser(_ app: XCUIApplication) throws -> XCUIElement {
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let browser = UITestConditions.element(app, "generated-report-browser")
        XCTAssertFalse(browser.exists)
        XCTAssertFalse(UITestConditions.element(app, "saved-memory-browser").exists)
        // Reveal the static landing row, then sample the existing protected native destination.
        let open = app.buttons["records-open-generated-reports"]
        XCTAssertTrue(open.label.contains("대화에서 생성한 자료"))
        try tap(open, in: app)
        NavigationUITestConditions.route(app, markers: ["generated-report-browser"])
        return open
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

extension AiFeatureNavigationUITests {
    /// The operator holds one Simulator pointer contact. XCTest supplies setup and verifies the released row.
    @MainActor
    func testGeneratedMaterialClosesAfterOneContinuousReversal() throws {
        XCTAssertEqual(ProcessInfo.processInfo.environment["OROT_MATERIAL_SWIPE_INPUT"], "YES")
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "ai-feature-visit-questions",
            "-OROT_ROUTES_GENERATED_RECORDS", "synthetic",
            "-OROT_ROUTES_FIXTURE_SESSION", UUID().uuidString,
            "-OROT_TEST_MATERIAL_SWIPE_INPUT", "YES",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        try RoutesAppearanceUITestConditions.prepare(app)
        _ = try GeneratedRecordsRoutesUITestConditions.openBrowser(app)
        let key = "summary:synthetic-routes-possibilities"
        let row = app.buttons["generated-report-\(key)"]
        let delete = app.buttons["generated-report-remove-\(key)"]
        let marker = UITestConditions.element(app, "material-swipe-reversal-observation")
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(row.isHittable)
        XCTAssertFalse(delete.exists)
        let closed = row.frame
        row.coordinate(withNormalizedOffset: CGVector(dx: 0.82, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: row.coordinate(withNormalizedOffset: CGVector(dx: 0.36, dy: 0.5)))
        XCTAssertTrue(delete.waitForExistence(timeout: 10) && delete.isEnabled && delete.isHittable)
        XCTAssertTrue(marker.exists)
        XCTAssertEqual(marker.label, "waiting")
        RecordingFixtureUITestConditions.capture(app, "material-swipe-initial-reveal", testCase: self)

        print("Orot material gesture ready. Keep one pointer held, pull at least 48 pt left past capture, reverse to the capture point, and release near it with a small vertical offset.")
        let received = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            marker.exists && marker.label.hasPrefix("{")
        }, object: nil)
        let result = XCTWaiter.wait(for: [received], timeout: 120)
        RecordingFixtureUITestConditions.capture(app, "material-swipe-after-input", testCase: self)
        XCTAssertEqual(result, .completed, "One continuous reversal was not observed on the synthetic row")
        let data = Data(marker.label.utf8)
        let witness = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        witness.name = "material-swipe-one-contact-release"
        witness.lifetime = .keepAlways
        add(witness)
        let release = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Double])
        let pull = try XCTUnwrap(release["pull"])
        let heldReturn = try XCTUnwrap(release["heldReturn"])
        let x = try XCTUnwrap(release["releaseX"])
        let y = try XCTUnwrap(release["releaseY"])
        XCTAssertGreaterThanOrEqual(pull, 48)
        XCTAssertGreaterThanOrEqual(heldReturn, 36)
        XCTAssertGreaterThanOrEqual(pull + x, 36)
        XCTAssertLessThanOrEqual(abs(x), abs(y))
        XCTAssertLessThanOrEqual(abs(y), 12)

        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            row.exists && row.isHittable && !delete.exists &&
                abs(row.frame.minX - closed.minX) <= 1 && abs(row.frame.minY - closed.minY) <= 1
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [settled], timeout: 10), .completed)
        XCTAssertFalse(app.alerts.firstMatch.exists)
        XCTAssertFalse(UITestConditions.element(app, "generated-report-detail").exists)
        RecordingFixtureUITestConditions.capture(app, "material-swipe-closed-row", testCase: self)
    }
}
