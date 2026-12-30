import XCTest

/// Verifies the saved-source detail uses the shared native Back rather than a content link.
@MainActor
enum MedicalDocumentNavigationUITestConditions {
    static func assertSharedSavedSourceBack(_ app: XCUIApplication) throws {
        if let back = try NavigationUITestConditions.backPresentation(app).action {
            XCTAssertTrue(back.control.isHittable, app.debugDescription)
            XCTAssertGreaterThanOrEqual(back.control.frame.width, 44)
            XCTAssertGreaterThanOrEqual(back.control.frame.height, 44)
        }
        XCTAssertFalse(UITestConditions.element(app, "medical-document-source-back").exists, app.debugDescription)
    }
}

/// Selects the host-seeded synthetic image through Photos and reads the committed source after relaunch.
final class MedicalDocumentPhotoJourneyUITests: OrotFailFastTestCase {
    @MainActor
    func testSelectedPhotoSavesAndSurvivesRelaunch() throws {
        // Xcode strips TEST_RUNNER_ when forwarding the admitted Duo flag to XCTest.
        let isDuoPhotoValidation =
            ProcessInfo.processInfo.environment["OROT_DUO_PHOTO_VALIDATION"] == "YES"
        let app = XCUIApplication()
        defer { app.terminate() }
        // The separate appearance journey covers onboarding; this test seeds only its neutral synthetic prerequisite.
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_E2E_PROBE", "medical-document-import",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "rag-conversation-screen"), in: app))
        NavigationUITestConditions.assertRetiredConversationTabAbsent(app)

        // Capture the existing shared Back in the same window before entering the document detail.
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        tap(app, "settings-open-permissions-and-sync")
        NavigationUITestConditions.route(app, markers: ["settings-permissions-and-sync-title"])
        let referenceBack = try NavigationUITestConditions.backPresentation(app)
        let referenceBackFrame = (referenceBack.action?.control ?? referenceBack.surface).frame
        let referenceToolbarFrame = referenceBack.surface.frame
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["settings-title"])
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        tap(app, "records-import-medical-photo")

        // The host seeds one synthetic image in the owned Simulator; selection remains in PHPicker.
        XCTAssertTrue(app.navigationBars["Photos"].waitForAppearance(), app.debugDescription)
        try MedicalDocumentPhotoSelectionUITestConditions.selectLeadingPhotoAndAwaitReview(app, testCase: self)
        XCTAssertTrue(node(app, "medical-document-review-original-photo").exists, app.debugDescription)
        let text = node(app, "medical-document-review-text-0")
        XCTAssertTrue(UITestConditions.text(text).lowercased().contains("synthetic clinic"), app.debugDescription)
        if isDuoPhotoValidation {
            let root = try NavigationUITestConditions.navigationAction(app, "navigation-tab-records")
            let save = node(app, "medical-document-save")
            let cancel = node(app, "medical-document-cancel")
            let review = node(app, "medical-document-review-content")
            XCTAssertTrue(review.exists, app.debugDescription)
            XCTAssertGreaterThan(root.toolbar.frame.height, root.toolbar.frame.width)
            XCTAssertGreaterThanOrEqual(root.toolbar.frame.minX, review.frame.maxX - 1)
            XCTAssertTrue(save.exists && save.isHittable && cancel.exists && cancel.isHittable, app.debugDescription)
            XCTAssertGreaterThanOrEqual(save.frame.width, 44)
            XCTAssertGreaterThanOrEqual(save.frame.height, 44)
            XCTAssertGreaterThanOrEqual(cancel.frame.width, 44)
            XCTAssertGreaterThanOrEqual(cancel.frame.height, 44)
            XCTAssertFalse(save.frame.intersects(cancel.frame))
            XCTAssertFalse(save.frame.intersects(root.toolbar.frame))
            XCTAssertFalse(cancel.frame.intersects(root.toolbar.frame))
            let attachment = XCTAttachment(screenshot: app.screenshot())
            attachment.name = "synthetic-photo-review-duo"
            attachment.lifetime = .keepAlways
            add(attachment)
            save.tap()
        } else {
            tap(app, "medical-document-save")
        }

        let saved = node(app, "medical-document-source-0")
        XCTAssertTrue(saved.waitForAppearance(), app.debugDescription)
        tap(app, "medical-document-source-0", usesDuoViewport: isDuoPhotoValidation)
        try assertPhotoSource(app)
        assertPhotoViewerInteractions(app, usesDuoViewport: isDuoPhotoValidation)
        let documentBack = try NavigationUITestConditions.backPresentation(app)
        let documentBackFrame = (documentBack.action?.control ?? documentBack.surface).frame
        XCTAssertEqual(documentBack.action == nil, referenceBack.action == nil, app.debugDescription)
        if let action = documentBack.action {
            XCTAssertTrue(action.control.isHittable, app.debugDescription)
            XCTAssertEqual(action.control.label, "이전 화면으로 돌아가기")
        }
        XCTAssertFalse(node(app, "medical-document-source-back").exists, app.debugDescription)
        XCTAssertEqual(documentBackFrame.width, referenceBackFrame.width, accuracy: 0.5, app.debugDescription)
        XCTAssertEqual(documentBackFrame.height, referenceBackFrame.height, accuracy: 0.5, app.debugDescription)
        if isDuoPhotoValidation {
            // Compare the measured rail lane and visible Back target against the same native control.
            let firstRootTab = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
            XCTAssertEqual(referenceToolbarFrame.width, 48, accuracy: 0.5, app.debugDescription)
            XCTAssertEqual(documentBack.surface.frame.width, referenceToolbarFrame.width, accuracy: 0.5, app.debugDescription)
            XCTAssertEqual(documentBackFrame.width, 48, accuracy: 0.5, app.debugDescription)
            XCTAssertEqual(documentBackFrame.height, referenceBackFrame.height, accuracy: 0.5, app.debugDescription)
            XCTAssertEqual(documentBackFrame.midX, referenceBackFrame.midX, accuracy: 1, app.debugDescription)
            // The shared toolbar contains Back and tabs, so use the first tab to measure their actual gap.
            XCTAssertEqual(firstRootTab.control.frame.minY - documentBackFrame.maxY, 4, accuracy: 1, app.debugDescription)
        } else if documentBack.action == nil {
            XCTAssertEqual(documentBackFrame.minX, referenceBackFrame.minX, accuracy: 1, app.debugDescription)
            XCTAssertEqual(documentBackFrame.minY, referenceBackFrame.minY, accuracy: 1, app.debugDescription)
        } else {
            // Root tabs reclaim part of the bottom safe area, so compare vertical placement with their row.
            let records = try NavigationUITestConditions.navigationAction(app, "navigation-tab-records")
            let firstRootTab = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
            XCTAssertEqual(documentBackFrame.minX, referenceBackFrame.minX, accuracy: 1, app.debugDescription)
            XCTAssertEqual(documentBackFrame.midY, records.control.frame.midY, accuracy: 1, app.debugDescription)
            XCTAssertEqual(firstRootTab.control.frame.minX - documentBackFrame.maxX, 12, accuracy: 1, app.debugDescription)
            XCTAssertTrue(records.control.isHittable, app.debugDescription)
        }
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        XCTAssertTrue(saved.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(saved.isHittable, app.debugDescription)
        tap(app, "medical-document-source-0", usesDuoViewport: isDuoPhotoValidation)
        try assertPhotoSource(app)
        app.terminate()
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "rag-conversation-screen"), in: app))
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        tap(app, "medical-document-source-0", usesDuoViewport: isDuoPhotoValidation)
        try assertPhotoSource(app)
        // Reopen the full-size protected photo, not just the saved detail thumbnail.
        assertPhotoViewerInteractions(app, usesDuoViewport: isDuoPhotoValidation)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        XCTAssertTrue(node(app, "medical-document-source-0").isHittable, app.debugDescription)
    }

    @MainActor
    private func assertPhotoSource(_ app: XCUIApplication) throws {
        try MedicalDocumentNavigationUITestConditions.assertSharedSavedSourceBack(app)
        XCTAssertTrue(node(app, "medical-document-source-title").waitForAppearance(), app.debugDescription)
        XCTAssertTrue(node(app, "medical-document-source-evidence").exists, app.debugDescription)
        XCTAssertTrue(
            UITestConditions.text(node(app, "medical-document-source-text-0"))
                .lowercased().contains("synthetic clinic"),
            app.debugDescription,
        )
        XCTAssertTrue(
            node(app, "medical-document-source-original-image").waitForAppearance(),
            app.debugDescription,
        )
        XCTAssertFalse(
            node(app, "medical-document-source-original-image").label.isEmpty,
            app.debugDescription,
        )
        for suffix in ["zoom-in", "zoom-reset", "zoom-out"] {
            XCTAssertFalse(node(app, "medical-document-source-original-\(suffix)").exists, app.debugDescription)
        }
    }

    @MainActor
    private func assertPhotoViewerInteractions(_ app: XCUIApplication, usesDuoViewport: Bool) {
        // The accessible original image is the whole tappable box, not a toolbar action.
        let image = node(app, "medical-document-source-original-image")
        guard reveal(image, in: app, usesDuoViewport: usesDuoViewport, allowPartial: true) else { return }
        var visible = node(app, "navigation-route-scroll").frame.intersection(image.frame)
        if usesDuoViewport {
            visible = visible.intersection(node(app, "navigation-visible-viewport").frame)
        }
        guard !visible.isEmpty else {
            XCTFail("Expected a tappable portion of the saved photo: \(app.debugDescription)")
            return
        }
        image.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: visible.midX - image.frame.minX, dy: visible.midY - image.frame.minY))
            .tap()
        let preview = node(app, "medical-document-photo-fullscreen-image")
        let close = node(app, "medical-document-photo-fullscreen-close")
        XCTAssertTrue(preview.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(close.isHittable, app.debugDescription)
        XCTAssertGreaterThanOrEqual(close.frame.width, 44, app.debugDescription)
        XCTAssertGreaterThanOrEqual(close.frame.height, 44, app.debugDescription)
        preview.pinch(withScale: 1.7, velocity: 1.0)
        close.tap()
        XCTAssertTrue(image.waitForAppearance(), app.debugDescription)
        XCTAssertFalse(preview.exists, app.debugDescription)
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        UITestConditions.element(app, identifier)
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ identifier: String, usesDuoViewport: Bool = false) {
        let target = node(app, identifier)
        guard reveal(target, in: app, usesDuoViewport: usesDuoViewport) else { return }
        target.tap()
    }

    /// Scroll only within the measured route, accounting for Duo's landscape window viewport.
    @MainActor
    private func reveal(
        _ target: XCUIElement,
        in app: XCUIApplication,
        usesDuoViewport: Bool = false,
        allowPartial: Bool = false,
    ) -> Bool {
        guard target.waitForAppearance() else {
            XCTFail("Expected photo journey control to appear: \(app.debugDescription)")
            return false
        }
        let route = node(app, "navigation-route-scroll")
        if usesDuoViewport {
            // After Duo rotates, XCUIApplication.frame keeps portrait bounds while UIKit reports landscape.
            let windowViewport = node(app, "navigation-visible-viewport")
            guard windowViewport.exists else {
                XCTFail("Expected the measured Duo window viewport: \(app.debugDescription)")
                return false
            }
            func isWithinViewport() -> Bool {
                let viewport = windowViewport.frame.intersection(route.frame)
                return allowPartial ? viewport.intersects(target.frame) : viewport.contains(target.frame)
            }
            if !target.isHittable || !isWithinViewport() {
                route.swipeUp()
            }
            guard target.isHittable,
                  isWithinViewport()
            else {
                XCTFail("Expected photo journey control inside the measured Duo viewport: \(app.debugDescription)")
                return false
            }
        } else {
            if !target.isHittable {
                // Use the observed control position to avoid scrolling away from Back.
                if target.frame.midY < route.frame.midY {
                    route.swipeDown()
                } else {
                    route.swipeUp()
                }
            }
            guard target.isHittable else {
                XCTFail("Expected photo journey control to be hittable: \(app.debugDescription)")
                return false
            }
        }
        return true
    }
}
