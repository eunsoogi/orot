import XCTest

/// Exercises the production Overview route with a local appointment fixture and live native navigation geometry.
final class OverviewDuoUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    private func overviewArguments(_ category: String, rotation: Bool = false) -> [String] {
        ["-OROT_E2E_PROBE", "medical-appointment-app-navigation", "-OROT_HOME_CONVERSATION_VISIT", "YES",
         "-UIPreferredContentSizeCategoryName", category, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
            + (rotation ? ["-OROT_TEST_NAVIGATION_OBSERVATION", "YES"] : [])
    }
    /// Measure the large-text regression independently of scroll-driven reachability.
    @MainActor
    func testLargeTextOverviewActionsStayWithinContentWidth() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = overviewArguments("UICTContentSizeCategoryAccessibilityXXXL")
        app.launch()
        try RoutesAppearanceUITestConditions.prepare(app)
        let page = UITestConditions.element(app, "overview-overview-sections")
        XCTAssertTrue(page.waitForAppearance())
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        let identifiers = ["overview-artifact-visit-questions-create", "overview-metrics-edit"]
        // Visit Questions appears only for the confirmed future calendar fixture.
        for identifier in identifiers {
            XCTAssertTrue(UITestConditions.element(app, identifier).waitForExistence(timeout: 25), identifier)
        }
        // The edit action is disabled until the metric read completes and its cards are rendered.
        let edit = UITestConditions.element(app, "overview-metrics-edit")
        let metricsReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in edit.isEnabled }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [metricsReady]), .completed)
        let pageFrame = page.frame
        XCTAssertGreaterThan(pageFrame.width, 0)
        var previousY = -CGFloat.infinity
        for identifier in identifiers {
            let action = UITestConditions.element(app, identifier)
            XCTAssertTrue(action.exists, identifier)
            let frame = action.frame
            XCTAssertGreaterThanOrEqual(frame.height, 44, identifier)
            XCTAssertGreaterThan(frame.minY, previousY, identifier)
            XCTAssertGreaterThanOrEqual(frame.minX, pageFrame.minX - 1, identifier)
            XCTAssertLessThanOrEqual(frame.maxX, pageFrame.maxX + 1, identifier)
            previousY = frame.minY
        }
        if navigation.toolbar.frame.height > navigation.toolbar.frame.width {
            XCTAssertLessThanOrEqual(pageFrame.maxX, navigation.toolbar.frame.minX + 1)
        }
    }
    /// Measure the presented layout at either text size; rotation has its own registered journey.
    @MainActor
    func testOverviewContentClearsBottomNavigation() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        XCUIDevice.shared.orientation = .portrait
        for category in ["UICTContentSizeCategoryLarge", "UICTContentSizeCategoryAccessibilityXXXL"] {
            app.launchArguments = overviewArguments(category)
            app.launch()
            try RoutesAppearanceUITestConditions.prepare(app)
            try verifyReadingClearance(app)
            app.terminate()
        }
        app.launchArguments = overviewArguments("UICTContentSizeCategoryLarge")
        for cold in [false, true] {
            app.launch()
            try RoutesAppearanceUITestConditions.prepare(app)
            if cold { assertHeartCardPrecedesSleep(app) } else {
                try dragHeartCardAboveSleep(app)
            }
            app.terminate()
            XCTAssertEqual(app.state, .notRunning)
        }
    }
    @MainActor
    private func verifyReadingClearance(_ app: XCUIApplication) throws {
        // Observe settled, populated controls before measuring the end of the scroll.
        let visit = UITestConditions.element(app, "overview-artifact-visit-questions-create")
        let edit = UITestConditions.element(app, "overview-metrics-edit")
        let overview = app.buttons.matching(identifier: "navigation-tab-overview").firstMatch
        let metricsReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            visit.exists && edit.exists && edit.isEnabled && overview.exists && overview.isSelected
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [metricsReady], timeout: 25), .completed,
                       "The selected Overview must settle before measuring its reading endpoint")
        try OverviewMetricGeometryConditions.verifyReadingClearance(app, testCase: self)
    }
    @MainActor
    func testOverviewSummariesReflowAndVisitPreparationRemainsReachable() throws {
        let app = XCUIApplication()
        defer {
            app.terminate()
            XCUIDevice.shared.orientation = .portrait
        }
        app.launchArguments = overviewArguments("UICTContentSizeCategoryLarge", rotation: true)
        app.launch()
        try RoutesAppearanceUITestConditions.prepare(app)
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
        try verifyOverviewPanelsAndNavigationLane(app) // Preserve the original pre-rotation assurance.
        let portraitFrame = app.frame
        logOverviewRotationGeometry(app, phase: "before")
        XCUIDevice.shared.orientation = .landscapeLeft
        let observationStarted = ProcessInfo.processInfo.systemUptime
        var samples = 0
        var lastFrame = portraitFrame
        let landscape = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            samples += 1
            let frame = app.frame
            lastFrame = frame
            if samples == 1 || samples == 100 {
                // Keep the device request and both public frame observations distinct from the reflow oracle.
                let window = app.windows.firstMatch
                let windowFrame = window.exists ? String(describing: window.frame) : "unavailable"
                print("OROT_HOME_ROTATION sample=\(samples) device=\(XCUIDevice.shared.orientation.rawValue) initialApp=\(portraitFrame) app=\(frame) window=\(windowFrame)")
                self.logOverviewRotationGeometry(app, phase: "sample-\(samples)")
            }
            return frame.width > frame.height && abs(frame.width - portraitFrame.width) > 0.5
        }, object: nil)
        // This provisional diagnostic budget is not a rotation timing guarantee; synchronous AX reads may exceed it.
        let rotationResult = XCTWaiter.wait(for: [landscape], timeout: 10)
        let elapsed = ProcessInfo.processInfo.systemUptime - observationStarted
        print("OROT_HOME_ROTATION_END result=\(rotationResult.rawValue) elapsedSeconds=\(elapsed) samples=\(samples) device=\(XCUIDevice.shared.orientation.rawValue) lastApp=\(lastFrame)")
        logOverviewRotationGeometry(app, phase: "end")
        XCTAssertEqual(rotationResult, .completed, "The requested landscape frame was not observed within the diagnostic window")
        guard rotationResult == .completed else { return }
        try verifyOverviewPanelsAndNavigationLane(app)
        try verifyReadingClearance(app)

        app.terminate()
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = overviewArguments("UICTContentSizeCategoryAccessibilityXXXL")
        app.launch()
        try RoutesAppearanceUITestConditions.prepare(app)
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
        try verifyOverviewPanelsAndNavigationLane(app)
    }
    @MainActor
    private func assertHeartCardPrecedesSleep(_ app: XCUIApplication) {
        let heart = UITestConditions.element(app, "overview-heart-panel")
        let sleep = UITestConditions.element(app, "overview-metric-sleep")
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            heart.exists && sleep.exists && heart.frame.minY + 8 < sleep.frame.minY
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [settled]), .completed, "Heart stays above sleep after drop and relaunch")
    }
    @MainActor
    private func dragHeartCardAboveSleep(_ app: XCUIApplication) throws {
        let heart = UITestConditions.element(app, "overview-heart-panel")
        let sleep = UITestConditions.element(app, "overview-metric-sleep")
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        XCTAssertEqual(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "overview-widget-drag-")).count, 0)
        OverviewMetricScrollUITestConditions.revealCard(heart, in: app, homeScroll: scroll, navigationOcclusion: navigation.toolbar)
        let frame = app.frame
        let reading = scroll.scrollViews.firstMatch.frame.intersection(UITestConditions.element(app, "navigation-content-region").frame)
        let bottom = min(reading.maxY, UITestConditions.element(app, "conversation-floating-composer-overlay").frame.minY)
        let visible = CGRect(x: reading.minX + 16, y: reading.minY + 20, width: reading.width - 32, height: bottom - reading.minY - 34)
        let below = heart.frame.intersection(visible)
        let above = sleep.frame.intersection(visible)
        XCTAssertGreaterThan(heart.frame.minY, sleep.frame.minY)
        XCTAssertGreaterThan(min(below.height, above.height), 36, "A measurable body-to-body drag needs both visible cards")
        let origin = app.coordinate(withNormalizedOffset: .zero)
        let pickup = origin.withOffset(CGVector(dx: below.minX + below.width * 0.30 - frame.minX, dy: below.minY + 22 - frame.minY))
        let drop = origin.withOffset(CGVector(dx: above.midX - frame.minX, dy: above.midY - frame.minY))
        XCTContext.runActivity(named: "Whole widget body: hold, continuous drag, dwell and release") { _ in
            pickup.press(forDuration: 0.65, thenDragTo: drop, withVelocity: .slow, thenHoldForDuration: 0.50)
        }
        assertHeartCardPrecedesSleep(app)
    }

    /// The test marker keeps UIKit scene geometry separate from XCTest application and window frames.
    @MainActor
    private func logOverviewRotationGeometry(_ app: XCUIApplication, phase: String) {
        OverviewMetricGeometryConditions.logRotation(app, phase: phase, testCase: self)
    }

    /// Reflow metric checkboxes and Overview actions, keeping every native target reachable with larger text.
    @MainActor
    private func verifyOverviewPanelsAndNavigationLane(_ app: XCUIApplication) throws {
        let page = UITestConditions.element(app, "overview-overview-sections")
        XCTAssertTrue(page.waitForAppearance())
        let navigation: NavigationUITestConditions.NavigationAction
        do {
            navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        } catch {
            // Preserve the existing geometry receipt after failure without changing the selection oracle.
            _ = NavigationUITestConditions.observationSnapshot(app, testCase: self, attachmentName: "home-navigation-failure-geometry")
            throw error
        }
        XCTAssertTrue(navigation.control.isSelected)
        let homeScroll = UITestConditions.element(app, "navigation-route-scroll")
        XCTAssertTrue(homeScroll.waitForAppearance())
        OverviewMetricScrollUITestConditions.revealAndCaptureCards(
            in: app, homeScroll: homeScroll, navigation: navigation, testCase: self,
        )
        XCTAssertTrue(navigation.control.isSelected)
        OverviewMetricGeometryConditions.verify(app, testCase: self)
        var previousY = -CGFloat.infinity
        for identifier in ["overview-artifact-visit-questions-create", "overview-metrics-edit"] {
            let action = UITestConditions.element(app, identifier)
            XCTAssertTrue(action.waitForAppearance())
            if identifier == "overview-metrics-edit" {
                let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in action.isEnabled }, object: nil)
                XCTAssertEqual(UITestConditions.wait(for: [ready]), .completed)
            }
            // Frames preserve geometry checks independently of automatic target reveal.
            let frame = action.frame
            let pageFrame = page.frame
            XCTAssertFalse(frame.isEmpty, identifier)
            XCTAssertFalse(pageFrame.isEmpty, identifier)
            XCTAssertGreaterThanOrEqual(frame.height, 44, identifier)
            let relativeY = frame.minY - pageFrame.minY
            XCTAssertGreaterThan(relativeY, previousY, "Overview order must remain visit, metrics")
            previousY = relativeY
            XCTAssertGreaterThanOrEqual(frame.minX, pageFrame.minX - 1)
            XCTAssertLessThanOrEqual(frame.maxX, pageFrame.maxX + 1)
            if identifier == "overview-metrics-edit" {
                UITestConditions.scrollToAndTap(action, in: homeScroll)
                NavigationUITestConditions.route(app, markers: ["overview-metric-selection-screen"])
                XCTAssertTrue(app.staticTexts["지표를 2개 이상 선택하세요. 심박수는 단독으로 표시할 수 있어요."].waitForAppearance())
                let editorScroll = UITestConditions.element(app, "navigation-route-scroll")
                XCTAssertTrue(editorScroll.waitForAppearance())
                for metric in ["sleep", "heartRate", "bodyMass", "steps"] {
                    OverviewMetricScrollUITestConditions.toggleCheckboxAndAssertState(
                        app, identifier: "overview-metric-selection-\(metric)", in: editorScroll,
                    )
                }
                UITestConditions.scrollToAndTap(UITestConditions.element(app, "overview-metric-selection-cancel"), in: editorScroll)
                XCTAssertTrue(page.waitForAppearance())
            } else {
                // The inline Visit action can request inference. Reveal it, but test Back via read-only History.
                XCTAssertNotNil(FormUITestConditions.reveal(action, in: app, scroll: homeScroll,
                                                            towardTop: true, requireHittable: false, keyboardMayBeVisible: false))
                let history = UITestConditions.element(app, "conversation-composer-history")
                XCTAssertTrue(history.exists && history.isHittable)
                history.tap()
                NavigationUITestConditions.route(app, markers: ["conversation-read-only-transcript"])
                try NavigationUITestConditions.tapNavigation(app, "navigation-back")
                XCTAssertTrue(page.waitForAppearance())
                XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview").control.isSelected)
            }
        }
        if navigation.toolbar.frame.height > navigation.toolbar.frame.width {
            XCTAssertLessThanOrEqual(page.frame.maxX, navigation.toolbar.frame.minX + 1,
                                     "Overview content must stay outside the measured right navigation lane")
        }
    }
}
