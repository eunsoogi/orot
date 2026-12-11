import XCTest

/// Exercises the production Overview route with a local appointment fixture and live native navigation geometry.
final class OverviewDuoUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// Measure the large-text regression independently of scroll-driven reachability.
    @MainActor
    func testLargeTextOverviewActionsStayWithinContentWidth() throws {
        let app = XCUIApplication()
        defer { app.terminate() }
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = [
            "-OROT_E2E_PROBE", "medical-appointment-app-navigation",
            "-OROT_HOME_CONVERSATION_VISIT", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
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

    /// End-of-content clearance is a native scroll boundary, independent of Overview action activation.
    @MainActor
    func testOverviewContentClearsBottomNavigation() throws {
        let app = XCUIApplication()
        defer {
            app.terminate()
            XCUIDevice.shared.orientation = .portrait
        }
        XCUIDevice.shared.orientation = .portrait
        for category in ["UICTContentSizeCategoryLarge", "UICTContentSizeCategoryAccessibilityXXXL"] {
            app.launchArguments = [
                "-OROT_E2E_PROBE", "medical-appointment-app-navigation",
                "-OROT_HOME_CONVERSATION_VISIT", "YES",
                "-UIPreferredContentSizeCategoryName", category,
                "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
            ]
            app.launch()
            try RoutesAppearanceUITestConditions.prepare(app)
            try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
            try verifyBottomClearance(app)
            if category == "UICTContentSizeCategoryLarge" {
                let portraitWidth = app.frame.width
                XCUIDevice.shared.orientation = .landscapeLeft
                let landscape = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                    let frame = app.frame
                    return frame.width > frame.height && abs(frame.width - portraitWidth) > 0.5
                }, object: nil)
                XCTAssertEqual(UITestConditions.wait(for: [landscape]), .completed)
                try verifyBottomClearance(app)
                app.terminate()
                XCUIDevice.shared.orientation = .portrait
            }
        }
    }

    @MainActor
    private func verifyBottomClearance(_ app: XCUIApplication) throws {
        // The endpoint must represent populated content, not an earlier loading layout.
        for identifier in ["overview-artifact-visit-questions-create", "overview-metrics-edit"] {
            XCTAssertTrue(UITestConditions.element(app, identifier).waitForExistence(timeout: 25), identifier)
        }
        let edit = UITestConditions.element(app, "overview-metrics-edit")
        let metricsReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in edit.isEnabled }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [metricsReady]), .completed)
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        if navigation.toolbar.frame.height <= navigation.toolbar.frame.width {
            try OverviewMetricGeometryConditions.verifyMetricGridAboveBar(app)
        }
    }

    @MainActor
    func testOverviewSummariesReflowAndVisitPreparationRemainsReachable() throws {
        let app = XCUIApplication()
        defer {
            app.terminate()
            XCUIDevice.shared.orientation = .portrait
        }

        app.launchArguments = [
            "-OROT_E2E_PROBE", "medical-appointment-app-navigation",
            "-OROT_HOME_APPOINTMENT_TIMING", "YES",
            // Enable the native marker consumed by the rotation diagnostics below.
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryLarge",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])

        try verifyOverviewPanelsAndNavigationLane(app)
        let portraitFrame = app.frame
        let portraitWidth = portraitFrame.width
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
            return frame.width > frame.height && abs(frame.width - portraitWidth) > 0.5
        }, object: nil)
        // This provisional diagnostic budget is not a rotation timing guarantee; synchronous AX reads may exceed it.
        let rotationResult = XCTWaiter.wait(for: [landscape], timeout: 10)
        let elapsed = ProcessInfo.processInfo.systemUptime - observationStarted
        print("OROT_HOME_ROTATION_END result=\(rotationResult.rawValue) elapsedSeconds=\(elapsed) samples=\(samples) device=\(XCUIDevice.shared.orientation.rawValue) lastApp=\(lastFrame)")
        logOverviewRotationGeometry(app, phase: "end")
        XCTAssertEqual(rotationResult, .completed, "The requested landscape frame was not observed within the diagnostic window")
        guard rotationResult == .completed else { return }
        try verifyOverviewPanelsAndNavigationLane(app)

        app.terminate()
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = [
            "-OROT_E2E_PROBE", "medical-appointment-app-navigation",
            "-OROT_HOME_APPOINTMENT_TIMING", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
        try verifyOverviewPanelsAndNavigationLane(app)
    }

    /// The test marker keeps UIKit scene geometry separate from XCTest application and window frames.
    @MainActor
    private func logOverviewRotationGeometry(_ app: XCUIApplication, phase: String) {
        OverviewMetricGeometryConditions.logRotation(app, phase: phase, testCase: self)
    }

    /// Reflow metric checkboxes and Overview actions, keeping every native target reachable with larger text.
    @MainActor
    private func verifyOverviewPanelsAndNavigationLane(
        _ app: XCUIApplication,
    ) throws {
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
