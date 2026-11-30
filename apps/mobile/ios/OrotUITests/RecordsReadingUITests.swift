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
        let metadata = UITestConditions.element(app, "saved-memory-metadata")
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        assertReadingLane(app, body: body)
        XCTAssertTrue(body.label.contains("Synthetic memory passage 1."))
        XCTAssertTrue(body.label.contains("Synthetic memory passage 18."))
        XCTAssertTrue(FormUITestConditions.readingEdgesReachable(body, app: app, page: scroll, scroll: scroll))
        _ = try XCTUnwrap(FormUITestConditions.reveal(metadata, in: app, scroll: scroll, requireHittable: false))
        let heading = try nestedText(app, label: "저장 정보")
        XCTAssertTrue(heading.isHittable)
        XCTAssertTrue(metadata.frame.contains(heading.frame))
        XCTAssertLessThanOrEqual(body.frame.maxY, heading.frame.minY)
        XCTAssertGreaterThan(body.frame.maxY, scroll.frame.minY)
        XCTAssertLessThanOrEqual(body.frame.maxY, scroll.frame.maxY)
        let review = try nestedText(app, label: "사용자 확인")
        XCTAssertTrue(metadata.frame.contains(review.frame))
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        let summary = app.buttons["saved-memory-entry-generated-report:reading-summary-turn"]
        _ = try XCTUnwrap(FormUITestConditions.reveal(summary, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(summary.isHittable && !summary.label.isEmpty)
        summary.tap()
        let content = UITestConditions.element(app, "health-summary-card")
        XCTAssertTrue(UITestConditions.exists(content))
        let summaryText = "Synthetic summary opening. " + String(repeating: "Synthetic summary continuation. ", count: 18) + "Synthetic summary ending."
        let prose = try nestedText(app, label: summaryText)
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

    /// Require the observed parent-child AX pair, not an arbitrary match or two independent labels.
    @MainActor
    private func nestedText(_ app: XCUIApplication, label: String) throws -> XCUIElement {
        let matches = app.staticTexts.matching(identifier: label)
        XCTAssertEqual(matches.count, 2, "Expected one nested AX pair for \(label)")
        let parents = matches.containing(.staticText, identifier: label)
        XCTAssertEqual(parents.count, 1, "Expected exactly one parent of the matching AX pair")
        guard matches.count == 2, parents.count == 1 else { throw ReadingHierarchyError.ambiguous }
        let parent = parents.element
        let children = parent.descendants(matching: .staticText).matching(identifier: label)
        XCTAssertEqual(children.count, 1)
        guard children.count == 1 else { throw ReadingHierarchyError.ambiguous }
        XCTAssertEqual(parent.frame, children.element.frame)
        return parent
    }

    private enum ReadingHierarchyError: Error { case ambiguous }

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
