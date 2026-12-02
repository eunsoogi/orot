import XCTest

/// Observes only native navigation using synthetic local records; import/picker coverage remains in its original journey.
@MainActor
final class SavedDocumentNavigationUITests: OrotFailFastTestCase {
    func testSavedSourceSupportsEdgeSwipeAndSharedBackFromRecentRecords() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_E2E_PROBE", "medical-document-import",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-OROT_TEST_SAVED_DOCUMENT_NAVIGATION", "synthetic",
        ]
        app.launch()
        defer { app.terminate() }
        XCTAssertTrue(UITestConditions.element(app, "rag-conversation-screen").waitForAppearance(), app.debugDescription)
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let all = UITestConditions.element(app, "records-recent-view-all")
        FormUITestConditions.reveal(all, in: app, scroll: UITestConditions.element(app, "navigation-route-scroll"))
        XCTAssertTrue(all.isHittable, app.debugDescription)
        all.tap()
        let source = UITestConditions.element(app, "medical-document-source-0")
        XCTAssertTrue(source.waitForAppearance() && source.isHittable, app.debugDescription)
        XCTAssertTrue(source.label.contains("Synthetic navigation document 0"), app.debugDescription)
        source.tap()
        XCTAssertTrue(UITestConditions.element(app, "medical-document-source-view").waitForAppearance(), app.debugDescription)
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.5))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: end)
        XCTAssertTrue(source.waitForAppearance() && source.isHittable, app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "medical-document-source-view").exists, app.debugDescription)
        source.tap()
        XCTAssertTrue(UITestConditions.element(app, "medical-document-source-view").waitForAppearance(), app.debugDescription)
        try MedicalDocumentNavigationUITestConditions.assertSharedSavedSourceBack(app)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        XCTAssertTrue(source.waitForAppearance() && source.isHittable, app.debugDescription)
    }

    /// A drag outside readable content must move the real overflowing list without taking its Back action.
    func testRecentRecordsOuterStripScrollsWithoutStealingBack() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core", "-OROT_E2E_PROBE", "medical-document-import",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic", "-OROT_TEST_SAVED_DOCUMENT_NAVIGATION", "catalog",
            "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
        ]
        defer { app.terminate() }
        app.launch()
        XCTAssertTrue(UITestConditions.element(app, "rag-conversation-screen").waitForAppearance())
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let showAll = UITestConditions.element(app, "records-recent-view-all")
        FormUITestConditions.reveal(showAll, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(showAll.exists && showAll.isHittable)
        showAll.tap()
        let first = app.buttons["medical-document-source-0"]
        XCTAssertTrue(first.waitForAppearance() && first.isHittable)
        XCTAssertTrue(first.label.contains("Synthetic catalog 0.jpg"))
        XCTAssertFalse(showAll.exists, "The standalone list replaces the preview action")

        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        let back = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        let window = try XCTUnwrap(FormWindowOwnership.resolve(app, scroll: scroll, target: back.control))
        let content = UITestConditions.element(app, "navigation-content-region")
        let readable = content.frame
        let rail = back.toolbar.frame
        let viewport = scroll.frame.intersection(window.frame)
        let stripEnd = min(rail.minX, viewport.maxX)
        XCTAssertTrue(content.exists && !readable.isEmpty && !viewport.isEmpty)
        XCTAssertGreaterThan(rail.height, rail.width)
        XCTAssertGreaterThan(stripEnd, readable.maxX, "The scroll owner must reach beyond readable content before the rail")
        let x = (readable.maxX + stripEnd) / 2
        let report = try XCTUnwrap(NavigationUITestConditions.observationSnapshot(app, testCase: self, attachmentName: "recent-records-outer-drag-native"))
        let geometry = try XCTUnwrap(report["windowGeometry"] as? [String: Any])
        let bounds = try XCTUnwrap(geometry["windowBounds"] as? [String: Double])
        XCTAssertEqual(try CGFloat(XCTUnwrap(bounds["width"])), window.frame.width, accuracy: 0.5)
        XCTAssertEqual(try CGFloat(XCTUnwrap(bounds["height"])), window.frame.height, accuracy: 0.5)
        let regions = try XCTUnwrap(geometry["reservedRegions"] as? [[String: Any]])
        let localX = x - window.frame.minX
        let reservedBottoms: [CGFloat] = regions.compactMap { region in
            guard region["isActive"] as? Bool == true,
                  let frame = region["frame"] as? [String: Double], let left = frame["x"], let width = frame["width"],
                  let top = frame["y"], let height = frame["height"], localX >= left, localX < left + width
            else { return nil }
            return window.frame.minY + CGFloat(top + height)
        }
        let top = max(viewport.minY, reservedBottoms.max() ?? viewport.minY)
        let bottom = viewport.maxY
        XCTAssertGreaterThan(bottom, top)
        let from = CGPoint(x: x, y: (top + bottom) / 2)
        let to = CGPoint(x: x, y: (top + from.y) / 2)

        let rows = scroll.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "medical-document-source-")).allElementsBoundByIndex
        XCTAssertTrue(rows.contains { $0.exists && $0.frame.maxY > viewport.maxY }, "The fixture must show actual vertical overflow")
        let visible = try XCTUnwrap(rows.last { $0.exists && $0.isHittable && viewport.contains($0.frame) })
        // Scrolling can change which rows occupy the original query indices.
        let anchors = scroll.buttons.matching(identifier: visible.identifier)
        XCTAssertEqual(anchors.count, 1)
        let anchor = anchors.element
        let label = anchor.label
        let before = anchor.frame
        let origin = window.coordinate(withNormalizedOffset: .zero)
        func point(_ value: CGPoint) -> XCUICoordinate {
            origin.withOffset(CGVector(dx: value.x - window.frame.minX, dy: value.y - window.frame.minY))
        }
        // A slow drag keeps the same row available for the before/after position comparison.
        point(from).press(forDuration: 0.1, thenDragTo: point(to), withVelocity: .slow, thenHoldForDuration: 0.2)
        XCTAssertEqual(anchors.count, 1)
        XCTAssertTrue(anchor.exists && !anchor.frame.isEmpty)
        XCTAssertEqual(anchor.label, label)
        XCTAssertEqual(scroll.frame.intersection(window.frame), viewport)
        XCTAssertLessThan(anchor.frame.minY, before.minY, "The same row must move upward after the outside drag")
        try NavigationUITestConditions.panelSnapshot(app, frames: [
            "viewport": viewport, "readable": readable, "rail": rail, "before": before, "after": anchor.frame,
            "drag": CGRect(x: x, y: to.y, width: 0, height: from.y - to.y),
        ], testCase: self)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        XCTAssertTrue(showAll.waitForAppearance() && showAll.isHittable)
    }

    /// Exercise the actual catalog with a persisted photo and synthetic file tiles.
    func testImportedCatalogKeepsItsScrollPositionAfterDetailBack() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_E2E_PROBE", "medical-document-import",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-OROT_TEST_SAVED_DOCUMENT_NAVIGATION", "catalog",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { app.terminate() }
        XCTAssertTrue(UITestConditions.element(app, "rag-conversation-screen").waitForAppearance(), app.debugDescription)
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        try importCatalogPhoto(app)
        let destination = UITestConditions.element(app, "records-open-imported-medical-documents")
        FormUITestConditions.reveal(destination, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(destination.isHittable, app.debugDescription)
        destination.tap()
        let scroll = UITestConditions.element(app, "medical-document-library-scroll")
        XCTAssertTrue(scroll.waitForAppearance(), app.debugDescription)
        let header = UITestConditions.element(app, "medical-document-library-header")
        let first = UITestConditions.element(app, "medical-document-source-0")
        let target = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Synthetic catalog 25.pdf")).firstMatch
        XCTAssertTrue(first.waitForAppearance() && first.isHittable, app.debugDescription)
        XCTAssertFalse(first.label.contains("Synthetic catalog"), "The photo saved in this journey must lead the catalog.")
        XCTAssertTrue(header.waitForAppearance() && !header.frame.isEmpty, app.debugDescription)
        let restingHeader = header.frame
        // The visual material can overlap the first row; the title layout itself keeps its gap.
        XCTAssertEqual(first.frame.minY - restingHeader.maxY, 12, accuracy: 1)
        first.tap()
        let original = UITestConditions.element(app, "medical-document-source-original-image")
        XCTAssertTrue(original.waitForAppearance(), app.debugDescription)
        let extractedText = UITestConditions.element(app, "medical-document-source-text-0")
        XCTAssertTrue(UITestConditions.text(extractedText).lowercased().contains("synthetic clinic"), app.debugDescription)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        XCTAssertTrue(first.waitForAppearance() && first.isHittable, app.debugDescription)
        XCTAssertEqual(first.frame.minY - restingHeader.maxY, 12, accuracy: 1)
        captureCatalog(app, "imported-document-catalog-at-rest")
        // Move part of the real photo under the header while leaving its lower area visible.
        let dragStart = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let dragEnd = dragStart.withOffset(CGVector(dx: 0, dy: -48))
        dragStart.press(forDuration: 0.1, thenDragTo: dragEnd, withVelocity: .slow, thenHoldForDuration: 0.2)
        XCTAssertLessThan(first.frame.minY, restingHeader.maxY)
        XCTAssertGreaterThan(first.frame.maxY, restingHeader.maxY)
        captureCatalog(app, "imported-document-catalog-photo-under-header")
        FormUITestConditions.reveal(target, in: app, scroll: scroll)
        XCTAssertTrue(target.isHittable, app.debugDescription)
        XCTAssertFalse(first.isHittable, app.debugDescription)
        XCTAssertEqual(header.frame.minY, restingHeader.minY, accuracy: 1)
        XCTAssertEqual(header.frame.maxY, restingHeader.maxY, accuracy: 1)
        captureCatalog(app, "imported-document-catalog-scrolled")
        let anchor = target.frame.minY
        let label = target.label
        XCTAssertTrue(label.contains("Synthetic catalog 25.pdf"), app.debugDescription)
        target.tap()
        XCTAssertTrue(UITestConditions.element(app, "medical-document-source-view").waitForAppearance(), app.debugDescription)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        XCTAssertTrue(target.waitForAppearance() && target.isHittable, app.debugDescription)
        XCTAssertEqual(target.label, label)
        XCTAssertEqual(target.frame.minY, anchor, accuracy: 2)
        XCTAssertFalse(first.isHittable, app.debugDescription)
    }

    private func importCatalogPhoto(_ app: XCUIApplication) throws {
        // Select and save through the product so the catalog uses a native stored original and its hash.
        let action = UITestConditions.element(app, "records-import-medical-photo")
        FormUITestConditions.reveal(action, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(action.isHittable, app.debugDescription)
        action.tap()
        let photos = app.navigationBars["Photos"]
        let status = UITestConditions.element(app, "medical-document-import-status")
        // A rejected pre-picker import reports a terminal Records status without presenting Photos.
        let openedOrRejected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            photos.exists || status.exists
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [openedOrRejected]), .completed)
        _ = try XCTUnwrap(photos.exists ? photos : nil, "Photo picker did not open: \(UITestConditions.text(status))")
        try MedicalDocumentPhotoSelectionUITestConditions.selectLeadingPhotoAndAwaitReview(app, testCase: self)
        let text = UITestConditions.element(app, "medical-document-review-text-0")
        XCTAssertTrue(UITestConditions.text(text).lowercased().contains("synthetic clinic"), app.debugDescription)
        let save = UITestConditions.element(app, "medical-document-save")
        FormUITestConditions.reveal(save, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(save.isHittable, app.debugDescription)
        save.tap()
        XCTAssertTrue(status.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(UITestConditions.text(status).contains("문서와 출처를 저장했어요."), app.debugDescription)
    }

    /// Keep the actual window for visual review of material outside the content lane.
    private func captureCatalog(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}

/// Uses UIKit's edge gesture on the real saved-source destination, not the content Back callback.
@MainActor
enum MedicalDocumentSwipeBackConditions {
    static func assertSwipeBackAndReopen(_ app: XCUIApplication) throws {
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.5))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: end)
        let source = UITestConditions.element(app, "medical-document-source-0")
        XCTAssertTrue(source.waitForAppearance() && source.isHittable, app.debugDescription)
        XCTAssertFalse(UITestConditions.element(app, "medical-document-source-view").exists, app.debugDescription)
        source.tap()
        XCTAssertTrue(UITestConditions.element(app, "medical-document-source-view").waitForAppearance(), app.debugDescription)
        try MedicalDocumentNavigationUITestConditions.assertSharedSavedSourceBack(app)
    }
}

/// Shares the unchanged real-import launch setup without exceeding the per-file source limit.
@MainActor
enum MedicalDocumentImportLaunchConditions {
    static func launch(_ app: XCUIApplication, fixture: String, largeText: Bool = false) {
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_E2E_PROBE", "medical-document-import",
            "-OROT_TEST_MEDICAL_DOCUMENT_FIXTURE", fixture,
            // Opt into the existing encrypted synthetic appearance fixture before the real app mounts.
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ] + (largeText ? ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"] : [])
        app.launch()
        XCTAssertTrue(UITestConditions.element(app, "rag-conversation-screen").waitForAppearance(), app.debugDescription)
        DebugUITestConditions.dismissWarningToast(app)
    }
}
