import XCTest

/// Exercises only synthetic saved records through the real Records and Memory routes.
final class RecordsReadingUITests: OrotFailFastTestCase {
    @MainActor
    func testSavedMemoryAndSummaryRemainReadableAtLargeText() throws {
        let app = XCUIApplication()
        ManualHistoryUITestSupport.launch(app, largeText: true, observeAppearance: true, seed: "reading")
        var original: AppearanceUITestConditions.Snapshot?
        defer {
            if let original { try? AppearanceUITestConditions.restore(original, returningTo: app, testCase: self) }
            UITestConditions.terminateStandaloneApp(app)
        }
        _ = try AppearanceUITestConditions.select(false, returningTo: app, testCase: self) { original = $0 }
        try ManualHistoryUITestSupport.openMemory(app)
        try openMemory(app, id: "reading-short", expected: "Synthetic short memory.")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try openMemory(app, id: "reading-long", expected: "Synthetic memory passage 18.")
        let body = UITestConditions.element(app, "saved-memory-verbatim")
        let metadata = app.staticTexts["저장 정보"]
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        XCTAssertTrue(body.label.contains("Synthetic memory passage 1."))
        XCTAssertTrue(body.label.contains("Synthetic memory passage 18."))
        FormUITestConditions.reveal(metadata, in: app, scroll: scroll)
        XCTAssertTrue(metadata.exists && metadata.isHittable)
        XCTAssertLessThanOrEqual(body.frame.maxY, metadata.frame.minY)
        XCTAssertGreaterThan(body.frame.maxY, scroll.frame.minY)
        XCTAssertLessThanOrEqual(body.frame.maxY, scroll.frame.maxY)
        XCTAssertTrue(app.staticTexts["사용자 확인"].exists)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        let summary = app.buttons["saved-memory-entry-generated-report:reading-summary-turn"]
        _ = try XCTUnwrap(FormUITestConditions.reveal(summary, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(summary.isHittable && !summary.label.isEmpty)
        summary.tap()
        let content = UITestConditions.element(app, "health-summary-card")
        XCTAssertTrue(UITestConditions.exists(content))
        let prose = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Synthetic summary ending.")).firstMatch
        XCTAssertTrue(UITestConditions.exists(prose))
        XCTAssertTrue(prose.label.contains("Synthetic summary opening."))
        let origin = UITestConditions.element(app, "saved-generated-report-origin")
        let detailScroll = UITestConditions.element(app, "navigation-route-scroll")
        FormUITestConditions.reveal(origin, in: app, scroll: detailScroll)
        XCTAssertTrue(origin.exists && origin.isHittable && !origin.label.isEmpty)
        XCTAssertLessThanOrEqual(prose.frame.maxY, origin.frame.minY)
        XCTAssertGreaterThan(prose.frame.maxY, detailScroll.frame.minY)
        XCTAssertLessThanOrEqual(prose.frame.maxY, detailScroll.frame.maxY)
        _ = try AppearanceUITestConditions.select(true, returningTo: app, testCase: self)
        XCTAssertTrue(UITestConditions.exists(origin) && origin.isHittable)
        XCTAssertTrue(prose.label.contains("Synthetic summary ending."))
    }

    @MainActor
    private func openMemory(_ app: XCUIApplication, id: String, expected: String) throws {
        let entry = app.buttons["saved-memory-entry-\(id)"]
        _ = try XCTUnwrap(FormUITestConditions.reveal(entry, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(entry.isHittable && entry.label.contains("Synthetic"))
        entry.tap()
        let body = UITestConditions.element(app, "saved-memory-verbatim")
        XCTAssertTrue(UITestConditions.exists(body))
        XCTAssertTrue(body.label.contains(expected))
    }
}
