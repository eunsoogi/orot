import XCTest

/// Drives UIKit's document picker with app-owned synthetic files and the production Records route.
final class MedicalDocumentImportJourneyUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testTextBasedPdfCanBeReviewedSavedAndOpenedWithProvenance() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        MedicalDocumentImportLaunchConditions.launch(app, fixture: "text-pdf", largeText: true)
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let page = recordsPage(app)
        let fileAction = recordsImportBodyAction(app)
        // VoiceOver uses a button's native accessibility label as its name.
        XCTAssertEqual(fileAction.label, "파일에서 의료 문서 가져오기")
        XCTAssertGreaterThan(fileAction.frame.height, 70, "Accessibility text must wrap within the file action.")
        XCTAssertTrue(fileAction.isHittable && page.frame.contains(fileAction.frame), app.debugDescription)
        capture(app, "medical-document-import-file-action-accessibility-xxxl")

        let photoAction = recordsImportPhotoBodyAction(app)
        XCTAssertEqual(photoAction.label, "사진에서 의료 문서 가져오기")
        XCTAssertGreaterThan(photoAction.frame.height, 70, "Accessibility text must wrap within the photo action.")
        XCTAssertTrue(photoAction.isHittable && page.frame.contains(photoAction.frame), app.debugDescription)
        capture(app, "medical-document-import-photo-action-accessibility-xxxl")

        recordsImportPhotoBodyAction(app).tap()
        XCTAssertTrue(app.navigationBars["Photos"].waitForAppearance(), app.debugDescription)
        capture(app, "medical-document-photo-picker")
        let photoPickerCancel = app.buttons["Cancel"]
        XCTAssertTrue(photoPickerCancel.waitForAppearance(), app.debugDescription)
        photoPickerCancel.tap()

        // The fixture only chooses UIDocumentPicker's starting directory; file selection stays native.
        tapRecordsImportBodyAction(app)
        selectPickerFile(app, "MedicalDocumentTextFixture.pdf")

        XCTAssertTrue(node(app, "medical-document-review-title").waitForAppearance(), app.debugDescription)
        let reviewedFilename = node(app, "medical-document-review-filename")
        XCTAssertTrue(reviewedFilename.exists, app.debugDescription)
        XCTAssertTrue(UITestConditions.text(reviewedFilename).contains("MedicalDocumentTextFixture.pdf"))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-review-description")).contains("자동으로 확정되지 않아요."))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-review-page-0")).contains("1쪽"))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-review-text-0")).contains("Synthetic medical document page one"))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-review-page-1")).contains("2쪽"))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-review-text-1")).contains("Synthetic medical document page two"))
        XCTAssertTrue(node(app, "medical-document-save").exists, app.debugDescription)
        XCTAssertTrue(node(app, "medical-document-cancel").exists, app.debugDescription)
        let reviewPage = recordsPage(app)
        let reviewPanel = node(app, "records-document-review-layout-primary")
        let previewPanel = node(app, "records-document-review-layout-secondary")
        XCTAssertTrue(reviewPanel.exists && previewPanel.exists, app.debugDescription)
        XCTAssertLessThan(reviewPanel.frame.minY, previewPanel.frame.minY, app.debugDescription)
        XCTAssertEqual(reviewPanel.frame.minX, previewPanel.frame.minX, accuracy: 1, app.debugDescription)
        XCTAssertEqual(reviewPanel.frame.width, previewPanel.frame.width, accuracy: 1, app.debugDescription)
        let lastPage = node(app, "medical-document-review-text-11")
        FormUITestConditions.reveal(lastPage, in: app, scroll: reviewPage)
        XCTAssertTrue(lastPage.isHittable && reviewPage.frame.contains(lastPage.frame), app.debugDescription)
        XCTAssertTrue(UITestConditions.text(lastPage).contains("Synthetic medical document page 12"))
        XCTAssertLessThan(node(app, "medical-document-review-title").frame.minY, reviewPage.frame.minY)
        let save = node(app, "medical-document-save")
        FormUITestConditions.reveal(save, in: app, scroll: reviewPage)
        XCTAssertTrue(save.isHittable && reviewPage.frame.contains(save.frame), app.debugDescription)
        let cancel = node(app, "medical-document-cancel")
        FormUITestConditions.reveal(cancel, in: app, scroll: reviewPage)
        XCTAssertTrue(cancel.isHittable && reviewPage.frame.contains(cancel.frame), app.debugDescription)
        capture(app, "medical-document-review-before-save")

        tap(app, "medical-document-save")
        let savedSource = node(app, "medical-document-source-0")
        XCTAssertTrue(savedSource.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(UITestConditions.text(savedSource).contains("MedicalDocumentTextFixture.pdf"))
        tap(app, "medical-document-source-0")
        try assertSavedSource(app)
        capture(app, "medical-document-source-with-provenance")
        MedicalDocumentViewerChromeUITestConditions.assertPdfPagesAndClose(app, in: recordsPage(app))
        try MedicalDocumentSwipeBackConditions.assertSwipeBackAndReopen(app)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        XCTAssertTrue(savedSource.waitForAppearance() && savedSource.isHittable, app.debugDescription)
        tap(app, "medical-document-source-0")
        try assertSavedSource(app)

        app.terminate()
        app.launch()
        XCTAssertTrue(node(app, "rag-conversation-screen").waitForAppearance(), app.debugDescription)
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        tap(app, "medical-document-source-0")
        try assertSavedSource(app)
        capture(app, "medical-document-source-after-relaunch")
        // The canvas reports a page only after painting the owned original.
        tap(app, "medical-document-file-open")
        let firstPage = app.images["페이지 1 / 12"]
        XCTAssertTrue(firstPage.waitForAppearance(), app.debugDescription)
        capture(app, "medical-document-original-pdf-page-one-after-relaunch")
        let nextPage = app.buttons["다음 페이지"]
        XCTAssertTrue(nextPage.isEnabled && nextPage.isHittable, app.debugDescription)
        nextPage.tap()
        let secondPage = app.images["페이지 2 / 12"]
        XCTAssertTrue(secondPage.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(firstPage.exists, app.debugDescription)
        capture(app, "medical-document-original-pdf-page-two-after-relaunch")
    }

    @MainActor
    func testPlainTextOriginalCanPageAndCloseWithoutPdfCounter() throws {
        try MedicalDocumentViewerChromeUITestConditions.assertPlainTextJourney { app in
            tapRecordsImportBodyAction(app)
            selectPickerFile(app, "MedicalDocumentPlainTextFixture.txt")
            tap(app, "medical-document-save")
            tap(app, "medical-document-source-0")
            return recordsPage(app)
        }
    }

    @MainActor
    func testDuplicateImportKeepsSavedOriginalAndProvenance() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        MedicalDocumentImportLaunchConditions.launch(app, fixture: "text-pdf")
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])

        tapRecordsImportBodyAction(app)
        selectPickerFile(app, "MedicalDocumentTextFixture.pdf")
        XCTAssertTrue(node(app, "medical-document-review-title").waitForAppearance(), app.debugDescription)
        tap(app, "medical-document-save")
        XCTAssertTrue(node(app, "medical-document-source-0").waitForAppearance(), app.debugDescription)

        tapRecordsImportBodyAction(app)
        selectPickerFile(app, "MedicalDocumentTextFixture.pdf")
        XCTAssertTrue(node(app, "medical-document-review-title").waitForAppearance(), app.debugDescription)
        tap(app, "medical-document-save")

        let duplicateStatus = node(app, "medical-document-import-status")
        XCTAssertTrue(duplicateStatus.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(UITestConditions.text(duplicateStatus).contains("같은 문서가 이미 저장되어 있어요."))
        XCTAssertTrue(node(app, "medical-document-source-0").exists)
        tap(app, "medical-document-source-0")
        try assertSavedSource(app)
        capture(app, "medical-document-source-after-duplicate-import")
    }

    @MainActor
    func testScannedPdfIsRejectedWithoutSavingSource() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        MedicalDocumentImportLaunchConditions.launch(app, fixture: "scanned-pdf")
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        tapRecordsImportBodyAction(app)
        selectPickerFile(app, "MedicalDocumentScannedFixture.pdf")

        let error = node(app, "medical-document-import-status")
        XCTAssertTrue(error.waitForAppearance(), app.debugDescription)
        // The fixture's first page is OCR-readable; the blank second page must refuse the whole import.
        XCTAssertTrue(UITestConditions.text(error).contains("2쪽의 글자를 읽지 못해 문서를 가져오지 않았어요."))
        XCTAssertFalse(node(app, "medical-document-review-title").exists)
        XCTAssertTrue(node(app, "medical-document-source-empty-list").exists)
        XCTAssertFalse(node(app, "medical-document-source-0").exists)
        capture(app, "medical-document-scanned-pdf-rejected")
    }

    @MainActor
    private func selectPickerFile(_ app: XCUIApplication, _ filename: String) {
        let displayName = (filename as NSString).deletingPathExtension
        let query = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@", displayName),
        )
        let file = query.firstMatch
        XCTAssertTrue(file.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(file.isHittable, app.debugDescription)
        file.tap()
    }

    @MainActor
    private func recordsImportPhotoBodyAction(_ app: XCUIApplication) -> XCUIElement {
        recordsImportAction(app, identifier: "records-import-medical-photo")
    }

    /// Verifies an import control belongs to Records' scroll area rather than the navigation rail.
    @MainActor
    private func recordsImportBodyAction(_ app: XCUIApplication) -> XCUIElement {
        recordsImportAction(app, identifier: "records-import-medical-document")
    }

    @MainActor
    private func recordsImportAction(_ app: XCUIApplication, identifier: String) -> XCUIElement {
        let matches = app.buttons.matching(identifier: identifier)
        let action = matches.firstMatch
        XCTAssertTrue(action.waitForAppearance(), app.debugDescription)
        XCTAssertEqual(matches.count, 1, app.debugDescription)
        let page = recordsPage(app)
        FormUITestConditions.reveal(action, in: app, scroll: page)
        XCTAssertTrue(action.isHittable && page.frame.contains(action.frame), app.debugDescription)
        return action
    }

    @MainActor
    private func tapRecordsImportBodyAction(_ app: XCUIApplication) {
        recordsImportBodyAction(app).tap()
    }

    @MainActor
    private func assertSavedSource(_ app: XCUIApplication) throws {
        // Verify the production native UI exposes each stable detail region after entry or relaunch.
        try MedicalDocumentNavigationUITestConditions.assertSharedSavedSourceBack(app)
        XCTAssertTrue(node(app, "medical-document-source-detail-layout-primary").exists, app.debugDescription)
        XCTAssertTrue(node(app, "medical-document-source-evidence").exists, app.debugDescription)
        XCTAssertTrue(node(app, "medical-document-source-title").waitForAppearance(), app.debugDescription)
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-source-title")).contains("MedicalDocumentTextFixture.pdf"))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-source-review-state")).contains("아직 검토되지 않았어요."))
        XCTAssertFalse(UITestConditions.text(node(app, "medical-document-source-imported-at")).isEmpty)
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-source-locator-0")).contains("1쪽 위치"))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-source-text-0")).contains("Synthetic medical document page one"))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-source-locator-1")).contains("2쪽 위치"))
        XCTAssertTrue(UITestConditions.text(node(app, "medical-document-source-text-1")).contains("Synthetic medical document page two"))
        let page = recordsPage(app)
        let lastSource = node(app, "medical-document-source-text-11")
        FormUITestConditions.reveal(lastSource, in: app, scroll: page)
        XCTAssertTrue(lastSource.isHittable && page.frame.contains(lastSource.frame), app.debugDescription)
        XCTAssertTrue(UITestConditions.text(lastSource).contains("Synthetic medical document page 12"))
    }

    @MainActor
    private func recordsPage(_ app: XCUIApplication) -> XCUIElement {
        // Keep the tagged viewport owner because Duo window selection cannot use its untagged child scroll view.
        let route = app.descendants(matching: .any).matching(identifier: "navigation-route-scroll")
        XCTAssertEqual(route.count, 1, app.debugDescription)
        let routeContainer = route.firstMatch
        XCTAssertTrue(routeContainer.exists && !routeContainer.frame.isEmpty, app.debugDescription)
        let scrollViews = routeContainer.scrollViews
        XCTAssertEqual(scrollViews.count, 1, app.debugDescription)
        let nativeScroll = scrollViews.firstMatch
        XCTAssertTrue(nativeScroll.exists && !nativeScroll.frame.isEmpty, app.debugDescription)
        XCTAssertEqual(nativeScroll.scrollViews.count, 0, app.debugDescription)
        return routeContainer
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        UITestConditions.element(app, identifier)
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ identifier: String) {
        let target = node(app, identifier)
        XCTAssertTrue(target.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(target, in: app, scroll: recordsPage(app))
        XCTAssertTrue(target.isHittable, app.debugDescription)
        target.tap()
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
