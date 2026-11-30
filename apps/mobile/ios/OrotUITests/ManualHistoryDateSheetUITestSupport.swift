import XCTest

/// Compare the same partial and reverse gestures on the real History and Memory routes.
@MainActor
enum MemorySwipeComparisonUITestSupport {
    static func verify() throws {
        let history = XCUIApplication()
        history.launchArguments = ["-OROT_TEST_SCENARIO", "conversation-visual", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        history.launch()
        defer { history.terminate() }
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(history, "rag-conversation-screen")))
        let input = UITestConditions.element(history, "rag-conversation-input")
        input.tap()
        input.typeText("Synthetic swipe comparison")
        history.buttons["rag-conversation-send"].tap()
        NavigationPageActionUITestConditions.tap(history, id: "rag-conversation-sessions-toggle", label: "대화 목록")
        let historyRow = history.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "conversation-history-session-")).firstMatch
        XCTAssertTrue(UITestConditions.exists(historyRow) && historyRow.isHittable)
        let historyDelete = history.buttons["삭제"].firstMatch
        compareSettlement(row: historyRow, action: historyDelete)
        history.terminate()

        let memory = XCUIApplication()
        ManualHistoryUITestSupport.launch(memory, seed: "known")
        defer { memory.terminate() }
        try ManualHistoryUITestSupport.openMemory(memory)
        let row = memory.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "saved-memory-entry-manual-history:")).firstMatch
        XCTAssertTrue(UITestConditions.exists(row) && row.isHittable)
        let delete = memory.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "saved-memory-delete-manual-history:")).firstMatch
        compareSettlement(row: row, action: delete)
        // Unlike History, a full swipe must not dispatch the Memory deletion.
        drag(row, from: 0.95, to: 0.05)
        XCTAssertTrue(UITestConditions.exists(row))
        XCTAssertFalse(memory.alerts.firstMatch.exists)
        XCTAssertTrue(UITestConditions.exists(delete) && delete.isHittable)
    }

    private static func compareSettlement(row: XCUIElement, action: XCUIElement) {
        drag(row, from: 0.9, to: 0.55)
        XCTAssertTrue(UITestConditions.exists(action) && action.isHittable)
        XCTAssertTrue(row.exists)
        drag(row, from: 0.3, to: 0.8)
        XCTAssertFalse(action.isHittable)
        XCTAssertTrue(row.exists)
    }

    private static func drag(_ row: XCUIElement, from: CGFloat, to: CGFloat) {
        row.coordinate(withNormalizedOffset: CGVector(dx: from, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: row.coordinate(withNormalizedOffset: CGVector(dx: to, dy: 0.5)))
    }
}

/// Shares the manual-history launch configuration across persistence and sheet journeys.
enum ManualHistoryUITestSupport {
    @MainActor
    static func launch(_ app: XCUIApplication, largeText: Bool = false, scenario: String? = nil, observeAppearance: Bool = false, observeGeometry: Bool = false, initialDate: String? = nil, seed: String = "known") {
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", scenario ?? "memory-history", "-OROT_TEST_MEMORY_SEED", seed, "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ] + (largeText ? ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"] : [])
            + (observeAppearance ? AppearanceUITestConditions.observationArguments : [])
            + (observeGeometry ? ["-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES"] : [])
            + (initialDate.map { ["-OROT_TEST_MANUAL_HISTORY_DATE", $0] } ?? [])
        app.launch()
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
    }

    /// Records only exposes a static entry; protected Memory reads belong to the child.
    @MainActor
    static func openMemory(_ app: XCUIApplication) throws {
        let browser = UITestConditions.element(app, "saved-memory-browser")
        guard !browser.exists else { return }
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        XCTAssertFalse(UITestConditions.element(app, "records-open-manual-history").exists)
        XCTAssertFalse(browser.exists)
        let entry = app.buttons["records-open-memory"]
        _ = try XCTUnwrap(FormUITestConditions.reveal(entry, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(entry.isHittable && entry.isEnabled)
        entry.tap()
        NavigationUITestConditions.route(app, markers: ["saved-memory-browser"])
    }

    @MainActor
    static func backFromMemory(_ app: XCUIApplication) throws {
        NavigationUITestConditions.route(app, markers: ["saved-memory-browser"])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-title"])
        XCTAssertFalse(UITestConditions.element(app, "saved-memory-browser").exists)
    }
}

/// Uses the real UIKit calendar; the test build fixes only the initial month.
enum ManualHistoryDateSheetUITestSupport {
    @MainActor
    static func exerciseDismissalsAndSelect(_ app: XCUIApplication, day: Int) {
        open(app)
        // open(_:) just established that this same control was hittable before presentation.
        XCTAssertFalse(UITestConditions.element(app, "manual-history-open-date-picker").isHittable, app.debugDescription)
        tapDay(app, day)
        app.buttons["manual-history-date-cancel"].tap()
        XCTAssertTrue(UITestConditions.element(app, "manual-history-open-date-picker").label.contains("달력에서 날짜 선택"))
        open(app)
        tapDay(app, day)
        let navigation = app.navigationBars["기준일"]
        XCTAssertTrue(UITestConditions.exists(navigation), app.debugDescription)
        let start = navigation.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95))
        start.press(forDuration: 0.1, thenDragTo: end)
        XCTAssertTrue(UITestConditions.element(app, "manual-history-open-date-picker").isHittable, app.debugDescription)
        XCTAssertTrue(UITestConditions.element(app, "manual-history-open-date-picker").label.contains("달력에서 날짜 선택"))
        select(app, day: day)
    }

    @MainActor
    static func select(_ app: XCUIApplication, day: Int) {
        open(app)
        tapDay(app, day)
        let done = app.buttons["manual-history-date-done"]
        XCTAssertTrue(UITestConditions.exists(done), app.debugDescription)
        done.tap()
    }

    @MainActor
    private static func open(_ app: XCUIApplication) {
        let button = UITestConditions.element(app, "manual-history-open-date-picker")
        FormUITestConditions.reveal(button, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(button.isHittable, app.debugDescription)
        button.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "manual-history-native-date-picker")), app.debugDescription)
    }

    @MainActor
    private static func tapDay(_ app: XCUIApplication, _ day: Int) {
        let picker = UITestConditions.element(app, "manual-history-native-date-picker")
        let predicate = NSPredicate(format: "label == %@ OR label CONTAINS[c] %@", String(day), "February \(day)")
        let date = picker.buttons.matching(predicate).firstMatch
        XCTAssertTrue(UITestConditions.exists(date) && date.isHittable, app.debugDescription)
        date.tap()
    }
}
