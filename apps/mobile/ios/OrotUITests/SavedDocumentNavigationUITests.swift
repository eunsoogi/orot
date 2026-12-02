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

    /// Exercise real catalog hit targets with disposable records at the largest system text size.
    func testImportedCatalogOpensEachSelectedSourceAtLargestText() throws {
        var documentResults = ["not-run", "not-run"]
        // Record both outcomes even if a thrown reveal or Back check ends the journey early.
        defer {
            let receipt = XCTAttachment(string: "document-0=\(documentResults[0])\ndocument-1=\(documentResults[1])")
            receipt.name = "imported-catalog-large-text-document-results"
            receipt.lifetime = .keepAlways
            add(receipt)
        }
        let app = XCUIApplication()
        let textSize = "UICTContentSizeCategoryAccessibilityXXXL"
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_E2E_PROBE", "medical-document-import",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-OROT_TEST_SAVED_DOCUMENT_NAVIGATION", "synthetic",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-OROT_TEST_NAVIGATION_FOCUS_OBSERVATION", "YES",
            "-UIPreferredContentSizeCategoryName", textSize,
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        XCTAssertTrue(UITestConditions.element(app, "rag-conversation-screen").waitForAppearance(), app.debugDescription)
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let destination = UITestConditions.element(app, "records-open-imported-medical-documents")
        _ = try XCTUnwrap(FormUITestConditions.reveal(destination, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(destination.isHittable && destination.isEnabled)
        destination.tap()

        let scroll = UITestConditions.element(app, "medical-document-library-scroll")
        XCTAssertTrue(scroll.waitForAppearance(), app.debugDescription)
        // The marker starts with an empty payload until the app window publishes its traits.
        let traitMarker = UITestConditions.element(app, "navigation-test-observation")
        let traitsReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            traitMarker.exists && UITestConditions.text(traitMarker).contains("contentSizeCategory")
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [traitsReady]), .completed)
        let observation = try XCTUnwrap(NavigationUITestConditions.observationSnapshot(app, testCase: self, attachmentName: "imported-catalog-large-text-traits"))
        let window = try XCTUnwrap(observation["windowGeometry"] as? [String: Any])
        let dock = try XCTUnwrap(window["dockControls"] as? [String: Any])
        XCTAssertEqual(dock["contentSizeCategory"] as? String, textSize)

        // The tile's accessible name can outlive clipped text. Retain the real
        // catalog image for visual wrap review and verify exact source titles after taps.
        for index in [1, 0] {
            let document = "synthetic-catalog-document-\(index)"
            documentResults[index] = "failed"
            let failureCount = testRun?.totalFailureCount
            try XCTContext.runActivity(named: document) { _ in
                let expected = "Synthetic navigation document \(index)"
                let tile = app.buttons["medical-document-source-\(index)"]
                _ = try XCTUnwrap(FormUITestConditions.reveal(tile, in: app, scroll: scroll), "\(document) reveal-tile")
                XCTAssertTrue(tile.isHittable && tile.isEnabled, "\(document) tile-hit-target")
                XCTAssertTrue(tile.label.hasPrefix(expected + ","), "\(document) tile-title")
                XCTAssertTrue(scroll.frame.insetBy(dx: -1, dy: -1).contains(tile.frame), "\(document) tile-viewport")
                captureCatalog(app, "imported-catalog-large-text-source-\(index)")
                tile.tap()

                let title = UITestConditions.element(app, "medical-document-source-title")
                XCTAssertTrue(title.waitForAppearance(), "\(document) open-detail: \(app.debugDescription)")
                XCTAssertEqual(UITestConditions.text(title), expected, "\(document) detail-title")
                try NavigationUITestConditions.tapNavigation(app, "navigation-back")
                XCTAssertTrue(scroll.waitForAppearance(), "\(document) return-to-catalog: \(app.debugDescription)")
            }
            if let failureCount, testRun?.totalFailureCount == failureCount {
                documentResults[index] = "passed"
            }
        }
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
