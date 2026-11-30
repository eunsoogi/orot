import XCTest

/// Exercises only synthetic saved records through the real Records and Memory routes.
final class RecordsReadingUITests: OrotFailFastTestCase {
    @MainActor
    func testCompactSavedMemoryAndSummaryRemainReadableAtLargeText() throws {
        try runReader(expectedExpanded: false)
    }

    /// Select this method on an open iPhone Duo; rotation alone does not establish an expanded window.
    @MainActor
    func testExpandedSavedMemoryAndSummaryRemainReadableAtLargeText() throws {
        try runReader(expectedExpanded: true)
    }

    @MainActor
    private func runReader(expectedExpanded: Bool) throws {
        let originalOrientation = XCUIDevice.shared.orientation
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        ManualHistoryUITestSupport.launch(app, largeText: true, observeAppearance: true, seed: "reading")
        var original: AppearanceUITestConditions.Snapshot?
        defer {
            if let original {
                try? AppearanceUITestConditions.restore(original, returningTo: app, testCase: self)
            }
            UITestConditions.terminateStandaloneApp(app)
            XCUIDevice.shared.orientation = originalOrientation
        }
        _ = try AppearanceUITestConditions.select(false, returningTo: app, testCase: self) { original = $0 }
        let width = app.frame.width
        if expectedExpanded {
            XCTAssertGreaterThanOrEqual(width, 600, "Requires an open iPhone Duo with an expanded window")
        } else {
            XCTAssertLessThan(width, 600, "Requires the compact iPhone 18 Pro fixture window")
        }
        try ManualHistoryUITestSupport.openMemory(app)
        try openMemory(app, id: "reading-short", expected: "Synthetic short memory.")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try openMemory(app, id: "reading-long", expected: "Synthetic memory passage 18.")
        let body = UITestConditions.element(app, "saved-memory-verbatim")
        let metadata = app.staticTexts["저장 정보"]
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        assertReadingLane(app, body: body)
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
        assertReadingLane(app, body: prose)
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

    /// Compare actual text bounds to the route's measured viewport and reading column, not the device envelope.
    @MainActor
    private func assertReadingLane(_ app: XCUIApplication, body: XCUIElement) {
        let viewport = UITestConditions.element(app, "navigation-route-scroll").frame
        let column = UITestConditions.element(app, "saved-memory-detail").frame
        let text = body.frame
        XCTAssertFalse(viewport.isEmpty)
        XCTAssertFalse(column.isEmpty)
        XCTAssertFalse(text.isEmpty)
        XCTAssertLessThanOrEqual(column.width, 736.5)
        XCTAssertGreaterThanOrEqual(column.minX, viewport.minX - 0.5)
        XCTAssertLessThanOrEqual(column.maxX, viewport.maxX + 0.5)
        XCTAssertGreaterThanOrEqual(text.minX, column.minX + 19.5)
        XCTAssertLessThanOrEqual(text.maxX, column.maxX - 19.5)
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
        assertReadingLane(app, body: body)
    }
}
