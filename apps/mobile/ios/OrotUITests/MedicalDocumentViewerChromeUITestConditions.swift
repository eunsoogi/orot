import XCTest

/// The imported-PDF journey opens its synthetic, already saved copy in the production native viewer.
@MainActor
enum MedicalDocumentViewerChromeUITestConditions {
    static func assertPdfPagesAndClose(_ app: XCUIApplication, in records: XCUIElement) {
        let (canvas, viewport) = openOriginal(app, in: records)
        expectPage(1, canvas: canvas)

        let more = app.buttons["medical-document-original-more"]
        if more.exists {
            XCTAssertTrue(more.isHittable, app.debugDescription)
            XCTAssertGreaterThanOrEqual(more.frame.width, 44)
            XCTAssertGreaterThanOrEqual(more.frame.height, 44)
            assertClear(of: [more], canvas: canvas, viewport: viewport)
            more.tap()
            let previous = app.buttons["이전 페이지"]
            XCTAssertTrue(previous.waitForAppearance())
            XCTAssertFalse(previous.isEnabled)
            tapMenuAction("다음 페이지", in: app)
            expectPage(2, canvas: canvas)
            more.tap()
            tapMenuAction("이전 페이지", in: app)
            expectPage(1, canvas: canvas)
            more.tap()
            tapMenuAction("닫기", in: app)
        } else {
            let previous = app.buttons["medical-document-original-previous"]
            let next = app.buttons["medical-document-original-next"]
            let close = app.buttons["medical-document-original-close"]
            XCTAssertTrue(previous.exists)
            XCTAssertFalse(previous.isEnabled)
            XCTAssertTrue(close.isHittable && next.isHittable, app.debugDescription)
            assertClear(of: [close, previous, next], canvas: canvas, viewport: viewport)
            next.tap()
            expectPage(2, canvas: canvas)
            XCTAssertTrue(previous.isEnabled)
            previous.tap()
            expectPage(1, canvas: canvas)
            XCTAssertFalse(previous.isEnabled)
            close.tap()
        }

        expectDismissed(app, canvas: canvas)
    }

    static func assertPlainTextJourney(openSource: @MainActor (XCUIApplication) -> XCUIElement) throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        MedicalDocumentImportLaunchConditions.launch(app, fixture: "plain-text", largeText: true)
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let records = openSource(app)
        let source = UITestConditions.element(app, "medical-document-source-title")
        XCTAssertTrue(UITestConditions.text(source).contains("MedicalDocumentPlainTextFixture.txt"))

        let (canvas, viewport) = openOriginal(app, in: records)
        let first = canvas.label
        XCTAssertTrue(first.hasPrefix("Synthetic viewer paragraph 1."))
        XCTAssertFalse(UITestConditions.element(app, "medical-document-original-page-count").exists)

        let more = app.buttons["medical-document-original-more"]
        if more.exists {
            assertClear(of: [more], canvas: canvas, viewport: viewport)
            more.tap()
            let previous = app.buttons["이전 페이지"]
            XCTAssertTrue(previous.waitForAppearance())
            XCTAssertFalse(previous.isEnabled)
            tapMenuAction("다음 페이지", in: app)
            waitForLabel(NSPredicate(format: "label != %@ AND label CONTAINS %@", first, "Synthetic viewer paragraph"), on: canvas)
            more.tap()
            tapMenuAction("이전 페이지", in: app)
            waitForLabel(NSPredicate(format: "label == %@", first), on: canvas)
            more.tap()
            tapMenuAction("닫기", in: app)
        } else {
            let previous = app.buttons["medical-document-original-previous"]
            let next = app.buttons["medical-document-original-next"]
            let close = app.buttons["medical-document-original-close"]
            XCTAssertFalse(previous.isEnabled)
            XCTAssertTrue(next.waitForAppearance() && next.isHittable)
            assertClear(of: [close, previous, next], canvas: canvas, viewport: viewport)
            next.tap()
            waitForLabel(NSPredicate(format: "label != %@ AND label CONTAINS %@", first, "Synthetic viewer paragraph"), on: canvas)
            XCTAssertTrue(previous.isEnabled)
            previous.tap()
            waitForLabel(NSPredicate(format: "label == %@", first), on: canvas)
            XCTAssertFalse(previous.isEnabled)
            close.tap()
        }
        expectDismissed(app, canvas: canvas)
    }

    /// Beside a rail the document has a lane of its own. Elsewhere it fills the window under
    /// the buttons and starts below them.
    private static func assertClear(of controls: [XCUIElement], canvas: XCUIElement, viewport: XCUIElement) {
        for control in controls {
            XCTAssertGreaterThanOrEqual(control.frame.width, 44)
            XCTAssertGreaterThanOrEqual(control.frame.height, 44)
            XCTAssertFalse(canvas.frame.intersects(control.frame))
        }
        if let first = controls.first, viewport.frame.intersects(first.frame) {
            XCTAssertTrue(viewport.frame.contains(first.frame), "No bar takes the height of the buttons.")
        }
    }

    private static func openOriginal(_ app: XCUIApplication, in records: XCUIElement) -> (XCUIElement, XCUIElement) {
        let file = UITestConditions.element(app, "medical-document-file-open")
        FormUITestConditions.reveal(file, in: app, scroll: records, towardTop: true)
        XCTAssertTrue(file.isHittable, app.debugDescription)
        file.tap()
        let canvas = UITestConditions.element(app, "medical-document-original-content")
        let viewport = app.scrollViews["medical-document-original-viewport"]
        XCTAssertTrue(canvas.waitForAppearance() && viewport.waitForAppearance(), app.debugDescription)
        return (canvas, viewport)
    }

    private static func expectDismissed(_ app: XCUIApplication, canvas: XCUIElement) {
        let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: canvas)
        XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 5), .completed)
        XCTAssertTrue(UITestConditions.element(app, "medical-document-source-title").exists)
    }

    private static func tapMenuAction(_ label: String, in app: XCUIApplication) {
        let item = app.buttons[label]
        XCTAssertTrue(item.waitForAppearance() && item.isHittable)
        item.tap()
    }

    private static func expectPage(_ number: Int, canvas: XCUIElement) {
        XCTAssertTrue(canvas.waitForAppearance())
        let label = NSPredicate(format: "label == %@", "페이지 \(number) / 12")
        waitForLabel(label, on: canvas)
    }

    private static func waitForLabel(_ label: NSPredicate, on canvas: XCUIElement) {
        let prepared = XCTNSPredicateExpectation(predicate: label, object: canvas)
        XCTAssertEqual(XCTWaiter.wait(for: [prepared], timeout: 5), .completed, "The authorized canvas must actually paint this page.")
    }
}
