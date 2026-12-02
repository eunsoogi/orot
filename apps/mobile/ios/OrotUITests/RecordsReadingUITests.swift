import XCTest

/// Exercises only synthetic saved records through the real Records and Memory routes.
final class RecordsReadingUITests: OrotFailFastTestCase {
    @MainActor
    func testCompactSavedMemoryAndSummaryRemainReadableAtLargeText() throws {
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
        XCTAssertLessThan(width, 600, "Requires the compact iPhone 18 Pro fixture window")
        try ManualHistoryUITestSupport.openMemory(app)
        try openMemory(app, id: "reading-short", expected: "Synthetic short memory.")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try openMemory(app, id: "reading-long", expected: "Synthetic memory passage 18.")
        let body = UITestConditions.element(app, "saved-memory-verbatim")
        let metadata = UITestConditions.element(app, "saved-memory-metadata")
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        assertReadingLane(app, body: body)
        XCTAssertTrue(body.label.contains("Synthetic memory passage 1."))
        XCTAssertTrue(body.label.contains("Synthetic memory passage 18."))
        XCTAssertTrue(FormUITestConditions.readingEdgesReachable(body, app: app, page: scroll, scroll: scroll))
        _ = try XCTUnwrap(FormUITestConditions.reveal(metadata, in: app, scroll: scroll, requireHittable: false))
        let heading = try readerText("saved-memory-metadata-heading", in: scroll)
        _ = try XCTUnwrap(FormUITestConditions.reveal(heading, in: app, scroll: scroll))
        XCTAssertEqual(heading.label, "저장 정보")
        XCTAssertTrue(heading.isHittable)
        XCTAssertTrue(metadata.frame.contains(heading.frame))
        XCTAssertLessThanOrEqual(body.frame.maxY, heading.frame.minY)
        XCTAssertGreaterThan(body.frame.maxY, scroll.frame.minY)
        XCTAssertLessThanOrEqual(body.frame.maxY, scroll.frame.maxY)
        let review = try readerText("saved-memory-metadata-review", in: scroll)
        XCTAssertEqual(review.label, "사용자 확인")
        XCTAssertTrue(metadata.frame.contains(review.frame))
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        let summary = app.buttons["saved-memory-entry-generated-report:reading-summary-turn"]
        _ = try XCTUnwrap(FormUITestConditions.reveal(summary, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(summary.isHittable && !summary.label.isEmpty)
        summary.tap()
        let content = UITestConditions.element(app, "health-summary-card")
        XCTAssertTrue(UITestConditions.exists(content))
        let summaryText = "Synthetic summary opening. " + String(repeating: "Synthetic summary continuation. ", count: 18) + "Synthetic summary ending."
        let detailScroll = UITestConditions.element(app, "navigation-route-scroll")
        let prose = try readerText("saved-health-summary-section-0-body", in: detailScroll)
        XCTAssertEqual(prose.label, summaryText)
        assertReadingLane(app, body: prose)
        XCTAssertTrue(prose.label.contains("Synthetic summary opening."))
        let origin = UITestConditions.element(app, "saved-generated-report-origin")
        XCTAssertTrue(FormUITestConditions.readingEdgesReachable(prose, app: app, page: detailScroll, scroll: detailScroll))
        _ = try XCTUnwrap(FormUITestConditions.reveal(origin, in: app, scroll: detailScroll))
        XCTAssertTrue(origin.exists && origin.isHittable && !origin.label.isEmpty)
        XCTAssertLessThanOrEqual(prose.frame.maxY, origin.frame.minY)
        XCTAssertGreaterThan(prose.frame.maxY, detailScroll.frame.minY)
        XCTAssertLessThanOrEqual(prose.frame.maxY, detailScroll.frame.maxY)
        _ = try AppearanceUITestConditions.select(true, returningTo: app, testCase: self)
        XCTAssertTrue(UITestConditions.exists(origin) && origin.isHittable)
        XCTAssertTrue(prose.label.contains("Synthetic summary ending."))
    }

    /// Open the quarantined row by touch and verify its original only on the selected detail.
    @MainActor
    func testHistoricalMemoryReopensSameOriginalAfterForegroundReturn() throws {
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        ManualHistoryUITestSupport.launch(app, seed: "historical")
        try ManualHistoryUITestSupport.openMemory(app)
        let matches = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@",
            "saved-memory-entry-", "이 기억의 저장된 내용을 표시할 수 없어요.",
        ))
        let row = matches.firstMatch
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertEqual(matches.count, 1)
        XCTAssertTrue(row.isHittable)
        XCTAssertFalse(row.label.contains("합성 기록을 다음 진료에서 어떻게 확인할까요?"))
        let rowIdentifier = row.identifier
        row.tap()
        assertHistoricalOriginal(app)

        XCUIDevice.shared.press(.home)
        let background = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [background]), .completed)
        app.activate()
        assertHistoricalOriginal(app)

        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["saved-memory-browser"])
        XCTAssertTrue(UITestConditions.exists(app.buttons[rowIdentifier]))
        XCTAssertFalse(UITestConditions.element(app, "saved-memory-verbatim").exists)
    }

    @MainActor
    private func assertHistoricalOriginal(_ app: XCUIApplication) {
        let original = UITestConditions.element(app, "saved-memory-verbatim")
        XCTAssertTrue(UITestConditions.exists(original))
        let words = original.label.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        XCTAssertEqual(words, "사용자가 2026-11-01T09:00:00+09:00 예약을 위해 검토한 질문: 1. 합성 기록을 다음 진료에서 어떻게 확인할까요?")
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "saved-memory-historical-context")))
    }

    /// Resolve the identified text inside the current route scroll before using its label or frame.
    @MainActor
    private func readerText(_ identifier: String, in scroll: XCUIElement) throws -> XCUIElement {
        let matches = scroll.staticTexts.matching(NSPredicate(format: "identifier == %@", identifier))
        let unique = matches.count == 1
        return try XCTUnwrap(unique ? matches.element : nil, "Expected one reader text element for \(identifier)")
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
