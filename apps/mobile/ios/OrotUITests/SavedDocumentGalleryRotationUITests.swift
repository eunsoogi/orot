import XCTest

extension SavedDocumentNavigationUITests {
    /// Rotate the populated native Gallery and observe the same photo in both measured window shapes.
    func testGalleryPhotoThumbnailRecoversAfterRotation() throws {
        let app = XCUIApplication()
        let previousOrientation = XCUIDevice.shared.orientation
        defer {
            app.terminate()
            XCUIDevice.shared.orientation = previousOrientation
        }
        XCUIDevice.shared.orientation = .portrait
        let scroll = try openSyntheticPhotoCatalog(app)
        let first = scroll.buttons["medical-document-source-0"]
        XCTAssertTrue(first.waitForAppearance() && first.isHittable, app.debugDescription)
        XCTAssertFalse(first.label.contains("Synthetic catalog"), "The imported photo must lead the catalog.")
        XCTAssertLessThan(app.frame.width, app.frame.height)
        let portraitWidth = scroll.frame.width
        let photoLabel = first.label
        assertCatalogPhotoTile(first, in: app, scroll: scroll)

        XCUIDevice.shared.orientation = .landscapeLeft
        let rotated = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let frame = app.frame
            return frame.width > frame.height && scroll.exists && scroll.frame.width > portraitWidth
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [rotated], on: [scroll]), .completed, "Gallery did not reflow in landscape.")
        let photos = scroll.buttons.matching(NSPredicate(format: "label == %@", photoLabel))
        let photo = photos.element
        XCTAssertTrue(photo.waitForAppearance() && photo.isHittable, app.debugDescription)
        XCTAssertEqual(photos.count, 1)
        assertCatalogPhotoTile(photo, in: app, scroll: scroll)

        photo.tap()
        XCTAssertTrue(UITestConditions.element(app, "medical-document-source-original-image").waitForAppearance())
        let text = UITestConditions.element(app, "medical-document-source-text-0")
        XCTAssertTrue(UITestConditions.text(text).lowercased().contains("synthetic clinic"), app.debugDescription)
    }

    /// Both Gallery tests import a real synthetic asset before opening the populated production route.
    func openSyntheticPhotoCatalog(_ app: XCUIApplication) throws -> XCUIElement {
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_E2E_PROBE", "medical-document-import",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-OROT_TEST_SAVED_DOCUMENT_NAVIGATION", "catalog",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "rag-conversation-screen"), in: app))
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        try importCatalogPhoto(app)
        let destination = UITestConditions.element(app, "records-open-imported-medical-documents")
        FormUITestConditions.reveal(destination, in: app, scrollID: "navigation-route-scroll")
        XCTAssertTrue(destination.isHittable, app.debugDescription)
        destination.tap()
        let scroll = UITestConditions.element(app, "medical-document-library-scroll")
        XCTAssertTrue(scroll.waitForAppearance(), app.debugDescription)
        return scroll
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
        XCTAssertEqual(UITestConditions.wait(for: [openedOrRejected], on: [photos, status]), .completed)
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

    private func assertCatalogPhotoTile(_ photo: XCUIElement, in app: XCUIApplication, scroll: XCUIElement) {
        // The protected image is hidden from accessibility. A unit test of the grid and the native host test
        // own that the tile draws the picture of this document instead of its icon and file name.
        let placed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            photo.exists && photo.isHittable && scroll.frame.intersection(app.frame).contains(photo.frame)
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [placed], on: [photo, scroll]), .completed, "The photo tile must lie inside the Gallery.")
    }
}
