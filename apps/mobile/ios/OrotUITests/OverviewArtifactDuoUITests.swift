import XCTest

/// Observe the shipped Overview hierarchy on the dedicated, clean Duo fixture.
/// Launch the App-backed probe without appointment/HealthKit data and do not tap a production action.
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
        for tab in ["conversation", "home"] {
            XCTAssertFalse(UITestConditions.element(app, "navigation-tab-\(tab)").exists)
        }
        XCTAssertTrue(UITestConditions.element(app, "conversation-composer-history").exists)
        let dock = UITestConditions.element(app, "conversation-floating-composer-overlay")
        XCTAssertTrue(dock.waitForAppearance())
        XCTAssertLessThanOrEqual(scroll.frame.maxY, dock.frame.minY + 1,
                                 "The native reading viewport must stop above the dock")
        XCTAssertTrue(scroll.frame.height >= 200, "Large type must leave a usable reading viewport")

        // The host coverage manipulates authorized fixtures; this native test only observes real frames and reachability.
        XCTAssertFalse(UITestConditions.element(app, "overview-artifact-visit-questions").exists)
        for id in ["overview-artifact-daily-report-create",
                   "overview-create-possibility", "overview-artifact-health-summary-create"]
        {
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
        // Reveal the final real card's bottom edge, not an extra footer below it.
        let summary = UITestConditions.element(app, "overview-artifact-health-summary")
        XCTAssertTrue(summary.exists && scroll.exists && dock.exists)
        let final = summary.frame
        XCTAssertGreaterThanOrEqual(final.height, 44)
        let lastReadingBand = CGRect(x: final.minX, y: final.maxY - 44,
                                     width: final.width, height: 44)
        XCTAssertTrue(scroll.frame.insetBy(dx: -1, dy: -1).contains(lastReadingBand))
        XCTAssertLessThanOrEqual(lastReadingBand.maxY, dock.frame.minY + 1)
    }

    @MainActor
    private func verifySectionFrames(_ app: XCUIApplication) {
        // Read neighboring frames at the same scroll offset; absolute screen coordinates vary as controls are revealed.
        let ids = [
            "overview-next-visit-panel", "overview-recent-changes-section", "overview-artifact-daily-report",
            "overview-health-overview-section", "overview-metric-grid",
            "overview-disease-widget-slot", "overview-summary-widget-slot",
            "overview-possibility-artifact", "overview-artifact-health-summary",
        ]
        let frames = ids.map { id in
            let element = UITestConditions.element(app, id)
            XCTAssertTrue(element.exists, id)
            let frame = element.frame
            XCTAssertFalse(frame.isEmpty || frame.isNull, id)
            return frame
        }
        XCTAssertLessThanOrEqual(frames[0].maxY, frames[1].minY)
        // Immediate siblings in the shared metrics section are separated by its 16-point gap.
        XCTAssertEqual(frames[2].minY - frames[1].maxY, 16, accuracy: 1)
        XCTAssertEqual(frames[3].minY - frames[2].maxY, 16, accuracy: 1)
        XCTAssertTrue(frames[3].insetBy(dx: -1, dy: -1).contains(frames[4]))
        for index in [5, 6] {
            XCTAssertTrue(frames[4].insetBy(dx: -1, dy: -1).contains(frames[index]))
        }
        XCTAssertTrue(frames[5].insetBy(dx: -1, dy: -1).contains(frames[7]))
        XCTAssertTrue(frames[6].insetBy(dx: -1, dy: -1).contains(frames[8]))
        // Accessibility text stacks the actual typed widget slots in the common grid.
        XCTAssertLessThanOrEqual(frames[5].maxY, frames[6].minY)
        XCTAssertEqual(frames[5].width, frames[6].width, accuracy: 1)
        XCTAssertLessThanOrEqual(frames[7].maxY, frames[8].minY)
    }
}
