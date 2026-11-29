import XCTest

/// Observe the shipped Overview hierarchy on the dedicated, clean Duo fixture.
/// Launch the App-backed probe without appointment/HealthKit data and do not tap a production action.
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

        // The host coverage manipulates authorized fixtures; this native test only observes real frames and reachability.
        for intent in ["visit-questions", "daily-report", "possibilities", "health-summary"] {
            let id = "overview-artifact-\(intent)-create"
            let actions = app.buttons.matching(identifier: id)
            let action = actions.firstMatch
            XCTAssertNotNil(FormUITestConditions.reveal(action, in: app, scroll: scroll,
                                                        requireHittable: false, keyboardMayBeVisible: false), id)
            XCTAssertEqual(actions.count, 1, id)
            let frame = action.frame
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
    }

    @MainActor
    private func verifySectionFrames(_ app: XCUIApplication) {
        // Read neighboring frames at the same scroll offset; absolute screen coordinates vary as controls are revealed.
        let ids = [
            "overview-next-visit-panel", "overview-artifact-visit-questions",
            "overview-recent-changes-section", "overview-artifact-daily-report",
            "overview-health-overview-section", "overview-health-artifact-grid",
            "overview-artifact-possibilities", "overview-artifact-health-summary",
        ]
        let frames = ids.map { id in
            let element = UITestConditions.element(app, id)
            XCTAssertTrue(element.exists, id)
            let frame = element.frame
            XCTAssertFalse(frame.isEmpty || frame.isNull, id)
            return frame
        }
        XCTAssertLessThanOrEqual(frames[0].maxY, frames[1].minY)
        XCTAssertLessThanOrEqual(frames[1].maxY, frames[2].minY)
        // Immediate siblings in the shared metrics section are separated by its 16-point gap.
        XCTAssertEqual(frames[3].minY - frames[2].maxY, 16, accuracy: 1)
        XCTAssertEqual(frames[4].minY - frames[3].maxY, 16, accuracy: 1)
        XCTAssertTrue(frames[4].insetBy(dx: -1, dy: -1).contains(frames[5]))
        for index in [6, 7] {
            XCTAssertTrue(frames[5].insetBy(dx: -1, dy: -1).contains(frames[index]))
        }
        // Accessibility text stacks the pair, even when the rail leaves enough room at default size.
        XCTAssertLessThanOrEqual(frames[6].maxY, frames[7].minY)
        XCTAssertEqual(frames[6].width, frames[7].width, accuracy: 1)
    }
}
