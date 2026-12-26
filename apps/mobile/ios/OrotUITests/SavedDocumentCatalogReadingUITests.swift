import XCTest

@MainActor
extension SavedDocumentNavigationUITests {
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
        XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "rag-conversation-screen"), in: app))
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
        XCTAssertEqual(UITestConditions.wait(for: [traitsReady], on: [traitMarker]), .completed)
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
                let screenshot = XCTAttachment(screenshot: app.screenshot())
                screenshot.name = "imported-catalog-large-text-source-\(index)"
                screenshot.lifetime = .keepAlways
                add(screenshot)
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
}
