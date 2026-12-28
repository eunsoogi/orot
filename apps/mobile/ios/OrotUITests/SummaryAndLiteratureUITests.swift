import XCTest

final class SummaryAndLiteratureUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// A focused keyboard must deliver the first Search tap; only a synthetic search service is called.
    @MainActor
    func testLiteratureConsentSearchRecoveryAndCancelledReadAcrossAppearances() throws {
        let app = XCUIApplication()
        launch(app)
        var original: AppearanceUITestConditions.Snapshot?
        defer { restore(original, app: app) }
        for dark in [false, true] {
            try select(dark, app: app, original: &original)
            let suffix = dark ? "dark" : "light"
            node(app, "summary-visual-literature").tap()
            XCTAssertTrue(UITestConditions.exists(node(app, "external-medical-evidence-screen")))
            // Pre-search guidance stays in the page without a blank detail viewport.
            XCTAssertFalse(node(app, "external-evidence-result-panel").exists)
            XCTAssertFalse(node(app, "external-evidence-search").isEnabled)
            XCTAssertEqual(node(app, "external-medical-evidence-screen").scrollViews.count, 1)
            query(app, "sleep synthetic")
            LiteratureSearchObservation.capture(app, phase: "initial-before", testCase: self)
            node(app, "external-evidence-search").tap()
            LiteratureSearchObservation.capture(app, phase: "initial-after", testCase: self)
            if !dark {
                // The first tap must reach the denied state before explicit settings approval.
                try LiteratureConsentUITestConditions.approve(app)
                query(app, "sleep synthetic")
                LiteratureSearchObservation.capture(app, phase: "approved-before", testCase: self)
                node(app, "external-evidence-search").tap()
                LiteratureSearchObservation.capture(app, phase: "approved-after", testCase: self)
            }
            let title = app.staticTexts["합성 문헌: 활동과 수면 기록 해석"]
            XCTAssertTrue(UITestConditions.exists(title))
            capture(app, "literature-result-\(suffix)")

            // Selection updates provenance below the list in the same scrolling page.
            let secondResult = node(app, "external-evidence-publication-MED-SYNTHETIC-SECOND")
            XCTAssertTrue(node(app, "external-evidence-publication-MED-SYNTHETIC").isSelected)
            UITestConditions.scrollTo(secondResult, in: app)
            secondResult.tap()
            XCTAssertFalse(node(app, "external-evidence-publication-MED-SYNTHETIC").isSelected)
            XCTAssertTrue(UITestConditions.exists(node(app, "external-evidence-selected-source")))
            XCTAssertTrue(UITestConditions.exists(app.staticTexts["합성 문헌: 운동과 수면의 질"]))
            let open = node(app, "external-evidence-open-selected-source")
            let search = node(app, "external-evidence-search")
            // Hittability alone can leave the article under the floating search dock.
            // Require the same measured clearance at ordinary and accessibility text sizes.
            try LiteratureActionReveal.reveal(open, in: app, dock: search)
            XCTAssertTrue(app.frame.contains(open.frame))
            XCTAssertLessThanOrEqual(open.frame.maxY, search.frame.minY - 16)
            XCTAssertTrue(open.isHittable, open.debugDescription)
            XCTAssertGreaterThanOrEqual(open.frame.height, 44)
            if !dark {
                open.tap()
                XCTAssertTrue(UITestConditions.exists(node(app, "synthetic-article-opened")))
                try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            }
            XCTAssertEqual(node(app, "external-evidence-query").value as? String, "sleep synthetic")
            XCTAssertTrue(secondResult.isSelected)
            for (value, marker) in [("empty", "external-evidence-empty"), ("failure", "")] {
                query(app, value)
                node(app, "external-evidence-search").tap()
                let message = marker.isEmpty ? app.staticTexts["외부 자료를 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요."] : node(app, marker)
                XCTAssertTrue(UITestConditions.exists(message))
                capture(app, "literature-\(value)-\(suffix)")
            }
            query(app, "recovered synthetic")
            node(app, "external-evidence-search").tap()
            XCTAssertTrue(UITestConditions.exists(title))
            capture(app, "literature-recovered-\(suffix)")
            query(app, "pending synthetic")
            node(app, "external-evidence-search").tap()
            XCTAssertTrue(UITestConditions.exists(node(app, "external-evidence-loading")))
            capture(app, "literature-loading-\(suffix)")
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            XCTAssertTrue(UITestConditions.exists(node(app, "summary-visual-picker")))
            node(app, "summary-visual-literature").tap()
            XCTAssertFalse(node(app, "external-evidence-loading").exists)
            XCTAssertFalse(title.exists)
            capture(app, "literature-cancelled-\(suffix)")
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        }
        // Compare the same supplied title before and after a fresh large-text launch.
        node(app, "summary-visual-literature").tap()
        query(app, "long synthetic")
        node(app, "external-evidence-search").tap()
        let row = node(app, "external-evidence-publication-MED-SYNTHETIC")
        XCTAssertTrue(UITestConditions.exists(row))
        let defaultTitleHeight = row.frame.height
        app.terminate()
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "summary-visual-picker"), in: app))
        node(app, "summary-visual-literature").tap()
        query(app, "long synthetic")
        let search = node(app, "external-evidence-search")
        // Search belongs to the native action dock, not the scroll content beneath it.
        try NavigationPageActionUITestConditions.requireKeyboardAction(search, in: app, testCase: self)
        XCTAssertEqual(node(app, "external-evidence-query").value as? String, "long synthetic")
        search.tap()
        XCTAssertTrue(UITestConditions.exists(node(app, "external-evidence-selected-source")))
        XCTAssertTrue(row.frame.height.isFinite)
        XCTAssertGreaterThan(row.frame.height, defaultTitleHeight)
        let open = node(app, "external-evidence-open-selected-source")
        // The bottom article action must clear the actual XXXL dock, not only the scroll viewport.
        try LiteratureActionReveal.reveal(open, in: app, dock: search)
        XCTAssertTrue(app.frame.contains(open.frame))
        XCTAssertLessThanOrEqual(open.frame.maxY, search.frame.minY - 16)
        XCTAssertTrue(open.isHittable)
        XCTAssertGreaterThanOrEqual(open.frame.height, 44)
        capture(app, "literature-long-content-large-text")
        open.tap()
        XCTAssertTrue(UITestConditions.exists(node(app, "synthetic-article-opened")))
    }

    @MainActor
    private func query(_ app: XCUIApplication, _ text: String) {
        // Use native selection and synchronized characters; reject partial input before any search.
        let input = node(app, "external-evidence-query")
        XCTAssertTrue(FormUITestConditions.replace(input, with: text, in: app, scrollID: "external-medical-evidence-screen", useNativeSelectAllMenu: true))
    }

    @MainActor
    private func launch(_ app: XCUIApplication) {
        app.launchArguments = ["-OROT_TEST_SCENARIO", "summary-visual", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"] + AppearanceUITestConditions.observationArguments
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(node(app, "summary-visual-picker"), in: app))
    }

    @MainActor
    private func select(_ dark: Bool, app: XCUIApplication, original: inout AppearanceUITestConditions.Snapshot?) throws {
        var captured = original
        defer { original = captured }
        _ = try AppearanceUITestConditions.select(dark, returningTo: app, testCase: self, captureOriginal: {
            if captured == nil {
                captured = $0
            }
        })
    }

    @MainActor
    private func restore(_ original: AppearanceUITestConditions.Snapshot?, app: XCUIApplication) {
        if let original {
            do { try AppearanceUITestConditions.restore(original, returningTo: app, testCase: self) }
            catch { XCTFail("Could not restore owned Simulator appearance: \(error)") }
        }
        app.terminate()
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        RecordingFixtureUITestConditions.capture(app, name, testCase: self)
    }
}
