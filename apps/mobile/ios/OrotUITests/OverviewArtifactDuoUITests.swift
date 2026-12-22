import XCTest

/// Observe the shipped Overview hierarchy on the dedicated, clean Duo fixture.
/// Launch the App-backed probe with synthetic data; never request a model run.
/// Without an appointment the Visit Questions card is withheld, so it has no frame or action here.
final class OverviewArtifactDuoUITests: OrotFailFastTestCase {
    @MainActor
    func testOverviewArtifactActionsFollowNativeSections() throws {
        let app = XCUIApplication()
        defer {
            UITestConditions.terminateStandaloneApp(app)
            XCUIDevice.shared.orientation = .portrait
        }
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = [
            "-OROT_E2E_PROBE", "medical-appointment-app-navigation",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        try RoutesAppearanceUITestConditions.prepare(app)

        let page = UITestConditions.element(app, "overview-overview-sections")
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        XCTAssertTrue(page.waitForAppearance())
        XCTAssertTrue(scroll.waitForAppearance())
        let overview = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        XCTAssertTrue(overview.control.isSelected)
        for tab in ["records", "settings"] {
            XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-tab-\(tab)").control.exists)
        }
        NavigationUITestConditions.assertRetiredConversationTabAbsent(app)
        XCTAssertFalse(UITestConditions.element(app, "navigation-tab-home").exists)
        XCTAssertTrue(UITestConditions.element(app, "conversation-composer-history").exists)
        let dock = UITestConditions.element(app, "conversation-floating-composer-overlay")
        XCTAssertTrue(dock.waitForAppearance())
        XCTAssertLessThanOrEqual(scroll.frame.maxY, dock.frame.minY + 1,
                                 "The native reading viewport must stop above the dock")
        XCTAssertTrue(scroll.frame.height >= 200, "Large type must leave a usable reading viewport")

        // The host covers generation; native QA only enters the read-first analysis views.
        XCTAssertFalse(UITestConditions.element(app, "overview-artifact-visit-questions").exists)
        for id in ["overview-open-analysis-possibilities", "overview-open-analysis-health-summary"] {
            let actions = app.buttons.matching(identifier: id)
            let action = actions.firstMatch
            guard let frame = FormUITestConditions.reveal(action, in: app, scroll: scroll,
                                                          requireHittable: false, keyboardMayBeVisible: false)
            else {
                XCTFail("No reachable template action: \(id)")
                return
            }
            XCTAssertEqual(actions.count, 1, id)
            XCTAssertLessThanOrEqual(frame.maxY, dock.frame.minY + 1, id)
            let pageFrame = page.frame
            XCTAssertGreaterThanOrEqual(frame.height, 43.999, id)
            XCTAssertGreaterThanOrEqual(frame.minX, pageFrame.minX - 1, id)
            XCTAssertLessThanOrEqual(frame.maxX, pageFrame.maxX + 1, id)
            let rail = overview.toolbar.frame
            if rail.height > rail.width {
                XCTAssertLessThanOrEqual(frame.maxX, rail.minX + 1, id)
            }
        }
        XCTAssertFalse(UITestConditions.element(app, "overview-prepare-visit").exists)
        XCTAssertTrue(overview.control.isSelected)
        verifySectionFrames(app)
        XCTAssertFalse(UITestConditions.element(app, "overview-composer-reading-disclosure").exists)
        XCTAssertFalse(app.staticTexts["AI 답변은 진료를 대신하지 않아요."].exists)
        let rootToolbarFrame = overview.toolbar.frame
        for kind in ["possibilities", "health-summary"] {
            let entry = app.buttons["overview-open-analysis-\(kind)"]
            guard FormUITestConditions.reveal(entry, in: app, scroll: scroll,
                                              requireHittable: true, keyboardMayBeVisible: false) != nil
            else {
                XCTFail("Analysis entry is not reachable: \(kind)")
                return
            }
            entry.tap()
            // The former summary launcher opens Health Pattern Finder; Health Record Summary has no analysis view.
            let detailID = kind == "health-summary" ? "overview-health-pattern" : "overview-analysis-\(kind)"
            let detail = UITestConditions.element(app, detailID)
            XCTAssertTrue(detail.waitForAppearance())
            XCTAssertTrue(UITestConditions.element(app, "rag-conversation-input").isHittable)
            XCTAssertTrue(UITestConditions.element(app, "assistant-floating-profile-frame").exists)
            XCTAssertFalse(app.buttons["overview-analysis-back"].exists)
            let back = try NavigationUITestConditions.navigationAction(app, "navigation-back")
            if rootToolbarFrame.height > rootToolbarFrame.width {
                XCTAssertEqual(back.control.frame.midX, rootToolbarFrame.midX, accuracy: 2,
                               "A pushed report's Back should stay on the shared right rail")
            }
            try NavigationUITestConditions.tapNavigation(app, "navigation-back")
            XCTAssertTrue(page.waitForAppearance())
        }
    }

    @MainActor
    private func verifySectionFrames(_ app: XCUIApplication) {
        // Read neighboring frames at the same scroll offset; absolute screen coordinates vary as controls are revealed.
        let ids = [
            "overview-overview-sections", "overview-analysis-section", "overview-report-launchers",
            "overview-health-overview-section", "overview-metric-grid",
            "overview-disease-widget-slot", "overview-summary-widget-slot",
        ]
        let frames = ids.map { id in
            let element = UITestConditions.element(app, id)
            XCTAssertTrue(element.exists, id)
            let frame = element.frame
            XCTAssertFalse(frame.isEmpty || frame.isNull, id)
            return frame
        }
        XCTAssertTrue(frames[0].insetBy(dx: -1, dy: -1).contains(frames[1]))
        XCTAssertTrue(frames[1].insetBy(dx: -1, dy: -1).contains(frames[2]))
        XCTAssertTrue(frames[3].insetBy(dx: -1, dy: -1).contains(frames[4]))
        for index in [5, 6] {
            XCTAssertTrue(frames[2].insetBy(dx: -1, dy: -1).contains(frames[index]))
            XCTAssertFalse(frames[4].intersects(frames[index]), "Reports do not live in the health metric grid")
        }
    }
}
