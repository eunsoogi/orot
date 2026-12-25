import XCTest

/// Exercises the real native row, confirmation and source removal with a synthetic original.
@MainActor
enum ManualHistorySwipeUITestSupport {
    static func verify() throws {
        verifyHistorySettlement()
        let app = XCUIApplication()
        ManualHistoryUITestSupport.launch(app, seed: "known")
        defer { app.terminate() }
        try ManualHistoryUITestSupport.openMemory(app)
        let row = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier BEGINSWITH %@", "saved-memory-entry-manual-history:"),
        ).firstMatch
        XCTAssertTrue(UITestConditions.exists(row), app.debugDescription)
        FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(row.isHittable)
        let table = app.tables.containing(.button, identifier: row.identifier).firstMatch
        XCTAssertTrue(table.exists && table.frame.insetBy(dx: -1, dy: -1).contains(row.frame), app.debugDescription)
        let initialRowTop = row.frame.minY
        // The detail screen has its own Remove button with the same spoken name.
        let delete = app.buttons.matching(NSPredicate(
            format: "label == %@ AND identifier != %@", "기록 삭제", "manual-history-delete",
        )).firstMatch
        let verifyList = {
            XCTAssertTrue(UITestConditions.element(app, "saved-memory-browser").exists, app.debugDescription)
            XCTAssertFalse(UITestConditions.element(app, "saved-memory-detail").exists, app.debugDescription)
            XCTAssertTrue(row.exists, app.debugDescription)
            XCTAssertEqual(row.frame.minY, initialRowTop, accuracy: 1, "A horizontal swipe must keep the row at its original vertical position.")
        }
        revealAndReverse(row, action: delete, in: app, afterDrag: verifyList)
        XCTAssertFalse(app.alerts.firstMatch.exists)
        drag(row, from: 0.95, to: 0.05)
        verifyList()
        XCTAssertTrue(UITestConditions.exists(delete) && delete.isHittable)
        XCTAssertTrue(row.exists)
        XCTAssertFalse(app.alerts.firstMatch.exists)
        delete.tap()
        let confirmation = app.alerts["기록 삭제"]
        XCTAssertTrue(UITestConditions.exists(confirmation), app.debugDescription)
        XCTAssertTrue(row.exists)
        confirmation.buttons["취소"].tap()
        XCTAssertTrue(UITestConditions.exists(row))
        drag(row, from: 0.9, to: 0.55)
        verifyList()
        XCTAssertTrue(UITestConditions.exists(delete) && delete.isHittable)
        delete.tap()
        XCTAssertTrue(UITestConditions.exists(confirmation))
        confirmation.buttons["기록과 수정 이력 삭제"].tap()
        let removed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: row)
        XCTAssertEqual(UITestConditions.wait(for: [removed], on: [row]), .completed)
    }

    private static func verifyHistorySettlement() {
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "conversation-visual", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        defer { app.terminate() }
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "rag-conversation-screen")))
        let input = UITestConditions.element(app, "rag-conversation-input")
        input.tap()
        input.typeText("Synthetic swipe comparison")
        app.buttons["rag-conversation-send"].tap()
        // The compact composer owns History; its action also dismisses the keyboard.
        let history = app.buttons["conversation-composer-history"]
        XCTAssertTrue(UITestConditions.exists(history) && history.isHittable, app.debugDescription)
        history.tap()
        let row = app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier BEGINSWITH %@", "conversation-history-session-"),
        ).firstMatch
        XCTAssertTrue(UITestConditions.exists(row) && row.isHittable, app.debugDescription)
        revealAndReverse(row, action: app.buttons["삭제"].firstMatch, in: app)
    }

    /// These are separate touches; continuous in-drag reversal still requires native evidence.
    private static func revealAndReverse(
        _ row: XCUIElement, action: XCUIElement, in app: XCUIApplication, afterDrag: () -> Void = {},
    ) {
        drag(row, from: 0.9, to: 0.55)
        afterDrag()
        XCTAssertTrue(UITestConditions.exists(action) && action.isHittable, app.debugDescription)
        XCTAssertTrue(row.exists)
        drag(row, from: 0.3, to: 0.8)
        afterDrag()
        XCTAssertFalse(action.isHittable)
        XCTAssertTrue(row.exists)
    }

    private static func drag(_ row: XCUIElement, from: CGFloat, to: CGFloat) {
        row.coordinate(withNormalizedOffset: CGVector(dx: from, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: row.coordinate(withNormalizedOffset: CGVector(dx: to, dy: 0.5)),
                   withVelocity: XCUIGestureVelocity(rawValue: 80), thenHoldForDuration: 0.5)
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
        // Seeding appearance can leave sync onboarding ahead of Overview. Choose Later without requesting Health access.
        let conversationID = "rag-conversation-screen"
        FirstRunOnboardingUITestConditions.skipRecordSync(app, before: UITestConditions.element(app, conversationID))
        NavigationUITestConditions.route(app, markers: [conversationID])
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
    static func verifyUnifiedList(_ app: XCUIApplication, original title: String, label: String) throws {
        try openMemory(app)
        let rows = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "saved-memory-entry-"))
        let original = rows.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label BEGINSWITH %@",
                                                 "saved-memory-entry-manual-history:", title)).firstMatch
        let retained = rows.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label BEGINSWITH %@",
                                                 "saved-memory-entry-manual-history:", "Synthetic retained dated original")).firstMatch
        let preference = rows.matching(NSPredicate(format: "label BEGINSWITH %@", "Synthetic independent preference.")).firstMatch
        XCTAssertTrue(UITestConditions.exists(original), app.debugDescription)
        XCTAssertTrue(UITestConditions.exists(retained), app.debugDescription)
        XCTAssertTrue(UITestConditions.exists(preference), app.debugDescription)
        // Both originals and the independent memory are listed, while the retained projection stays hidden.
        XCTAssertEqual(rows.count, 3)
        XCTAssertTrue(original.label.hasSuffix(label), original.label)
        XCTAssertTrue(retained.label.hasSuffix("기준일: 2024-01-07 직접 입력 미확인"), retained.label)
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
        app.buttons["date-selection-cancel"].tap()
        XCTAssertTrue(UITestConditions.element(app, "manual-history-open-date-picker").label.contains("달력에서 날짜 선택"))
        open(app)
        tapDay(app, day)
        assertTitleless(app)
        let cancel = app.buttons["date-selection-cancel"]
        let done = app.buttons["date-selection-done"]
        XCTAssertTrue(cancel.isHittable && done.isHittable, app.debugDescription)
        XCTAssertEqual(cancel.frame.midY, done.frame.midY, accuracy: 1)
        let sheet = UITestConditions.element(app, "date-selection-native-sheet").frame
        XCTAssertEqual(sheet.maxX - done.frame.maxX, 20, accuracy: 1)
        XCTAssertEqual(done.frame.minX - cancel.frame.maxX, 8, accuracy: 1)
        let line = cancel.frame.midY, picker = UITestConditions.element(app, "date-selection-native-picker")
        for id in ["date-selection-month-title", "date-selection-previous-month", "date-selection-next-month"] {
            let month = app.buttons[id]
            XCTAssertTrue(month.exists && !month.frame.intersects(cancel.frame) && !month.frame.intersects(done.frame))
        }
        picker.swipeUp()
        XCTAssertEqual(cancel.frame.midY, line, accuracy: 1, app.debugDescription)
        let window = app.frame
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let grabberTop = UITestConditions.element(app, "date-selection-native-sheet").frame.minY
        let start = origin.withOffset(CGVector(dx: window.width / 2, dy: grabberTop - window.minY + 8))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95))
        start.press(forDuration: 0.1, thenDragTo: end)
        XCTAssertTrue(UITestConditions.element(app, "manual-history-open-date-picker").isHittable, app.debugDescription)
        XCTAssertTrue(UITestConditions.element(app, "manual-history-open-date-picker").label.contains("달력에서 날짜 선택"))
        select(app, day: day)
    }

    @MainActor
    static func verifyDuoActionCenter(_ app: XCUIApplication, pageCenter: CGFloat) {
        open(app)
        assertTitleless(app)
        let picker = UITestConditions.element(app, "date-selection-native-picker")
        for id in ["date-selection-cancel", "date-selection-done"] {
            let matches = app.buttons.matching(identifier: id)
            XCTAssertEqual(matches.count, 1, app.debugDescription)
            let button = matches.firstMatch
            XCTAssertTrue(button.exists && button.isHittable, app.debugDescription)
            XCTAssertGreaterThanOrEqual(button.frame.width, 44)
            XCTAssertGreaterThanOrEqual(button.frame.height, 44)
            XCTAssertEqual(button.frame.midX, pageCenter, accuracy: 1, app.debugDescription)
            XCTAssertFalse(button.frame.intersects(picker.frame), app.debugDescription)
        }
        app.buttons["date-selection-cancel"].tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "manual-history-open-date-picker")), app.debugDescription)
        XCTAssertFalse(picker.exists, app.debugDescription)
    }

    @MainActor
    private static func assertTitleless(_ app: XCUIApplication) {
        XCTAssertFalse(app.navigationBars["기준일"].exists, app.debugDescription)
        let title = app.staticTexts["기준일"]
        XCTAssertFalse(title.exists && title.isHittable, app.debugDescription)
    }

    @MainActor
    static func select(_ app: XCUIApplication, day: Int) {
        open(app)
        tapDay(app, day)
        let done = app.buttons["date-selection-done"]
        XCTAssertTrue(UITestConditions.exists(done), app.debugDescription)
        done.tap()
    }

    @MainActor
    private static func open(_ app: XCUIApplication) {
        let button = UITestConditions.element(app, "manual-history-open-date-picker")
        FormUITestConditions.reveal(button, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(button.isHittable, app.debugDescription)
        button.tap()
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "date-selection-native-picker")), app.debugDescription)
    }

    @MainActor
    private static func tapDay(_ app: XCUIApplication, _ day: Int) {
        let picker = UITestConditions.element(app, "date-selection-native-picker")
        // Day names follow the app language (Korean), with the English form kept for other app languages.
        let predicate = NSPredicate(
            format: "label == %@ OR label CONTAINS[c] %@ OR label CONTAINS %@",
            String(day), "February \(day)", "2월 \(day)일",
        )
        let date = picker.buttons.matching(predicate).firstMatch
        XCTAssertTrue(UITestConditions.exists(date) && date.isHittable, app.debugDescription)
        date.tap()
    }
}
