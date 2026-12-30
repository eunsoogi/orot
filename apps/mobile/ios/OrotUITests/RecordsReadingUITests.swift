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

    /// Verify that foreground return retains the selected original and confirmed deletion removes its route.
    @MainActor
    func testHistoricalMemoryReopensSameOriginalAfterForegroundReturn() throws {
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        ManualHistoryUITestSupport.launch(app, seed: "historical")
        try ManualHistoryUITestSupport.openMemory(app)
        let matches = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@",
            "saved-memory-entry-", "합성 기록을 다음 진료에서 어떻게 확인할까요?",
        ))
        let row = matches.firstMatch
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertEqual(matches.count, 1)
        XCTAssertTrue(row.isHittable)
        XCTAssertTrue(row.label.contains("AI가 재사용하지 않아요"))
        let rowIdentifier = row.identifier
        row.tap()
        assertHistoricalOriginal(app)

        XCUIDevice.shared.press(.home)
        let background = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [background], on: [app]), .completed)
        app.activate()
        let foreground = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningForeground
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [foreground], on: [app]), .completed)
        assertHistoricalOriginal(app)

        // Foreground may already show the right text. Re-enter after the detail
        // has withdrawn to require a new selected-detail read of that same row.
        let reopenedRow = try returnToHistoricalRow(app, identifier: rowIdentifier)
        reopenedRow.tap()
        assertHistoricalOriginal(app)

        let deletionRow = try returnToHistoricalRow(app, identifier: rowIdentifier)
        deleteHistoricalOriginal(app, row: deletionRow)
        try ManualHistoryUITestSupport.backFromMemory(app)
        try ManualHistoryUITestSupport.openMemory(app)
        // Only a ready empty list proves that the deleted row stayed absent after a fresh protected read.
        XCTAssertTrue(UITestConditions.exists(app.staticTexts["아직 저장된 기억이 없어요."]))
        XCTAssertFalse(deletionRow.exists)
        XCTAssertFalse(UITestConditions.element(app, "saved-memory-verbatim").exists)
    }

    @MainActor
    private func returnToHistoricalRow(_ app: XCUIApplication, identifier: String) throws -> XCUIElement {
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        let browser = UITestConditions.element(app, "saved-memory-browser")
        let original = UITestConditions.element(app, "saved-memory-verbatim")
        let returned = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            browser.exists && !original.exists
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [returned], on: [browser, original]), .completed)
        let row = app.buttons[identifier]
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(row.isHittable && row.isEnabled)
        XCTAssertTrue(row.label.contains("합성 기록을 다음 진료에서 어떻게 확인할까요?"))
        return row
    }

    @MainActor
    private func deleteHistoricalOriginal(_ app: XCUIApplication, row: XCUIElement) {
        XCTAssertTrue(row.isHittable)
        // UIKit exposes the revealed contextual button by label, while the row has its own action.
        let delete = app.buttons.matching(NSPredicate(format: "label == %@", "기억 삭제")).element
        XCTAssertFalse(delete.isHittable)
        row.swipeLeft()
        XCTAssertTrue(UITestConditions.exists(delete) && delete.isHittable)
        delete.tap()
        let confirmation = app.alerts["기억 삭제"]
        XCTAssertTrue(UITestConditions.exists(confirmation))
        XCTAssertTrue(row.exists)
        let confirm = confirmation.buttons["삭제"]
        XCTAssertTrue(UITestConditions.exists(confirm) && confirm.isHittable)
        confirm.tap()
        XCTAssertTrue(UITestConditions.exists(app.staticTexts["아직 저장된 기억이 없어요."]))
        XCTAssertFalse(row.exists)
    }

    @MainActor
    private func assertHistoricalOriginal(_ app: XCUIApplication) {
        NavigationUITestConditions.route(app, markers: ["saved-memory-detail"])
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
