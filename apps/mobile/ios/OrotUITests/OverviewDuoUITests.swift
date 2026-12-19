import UIKit
import XCTest

/// Exercises the production Overview route with a local appointment fixture and live native navigation geometry.
final class OverviewDuoUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    private static let fixtureLanguage = "en"

    private func overviewArguments(_ category: String, rotation: Bool = false) -> [String] {
        ["-OROT_E2E_PROBE", "medical-appointment-app-navigation", "-OROT_HOME_CONVERSATION_VISIT", "YES",
         "-UIPreferredContentSizeCategoryName", category, "-AppleLanguages", "(\(Self.fixtureLanguage))", "-AppleLocale", "en_US"]
            + (rotation ? ["-OROT_TEST_NAVIGATION_OBSERVATION", "YES"] : [])
    }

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
        XCTAssertTrue(!(navigation.toolbar.frame.height > navigation.toolbar.frame.width) || pageFrame.maxX <= navigation.toolbar.frame.minX + 1)
    }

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
        var layout: (width: CGFloat, paired: Bool)?
        for _ in 0 ..< 2 {
            app.launch()
            try RoutesAppearanceUITestConditions.prepare(app)
            layout = try checkWidgetSlots(app, prior: layout)
            app.terminate()
            XCTAssertEqual(app.state, .notRunning)
        }
    }

    @MainActor
    private func verifyReadingClearance(_ app: XCUIApplication) throws {
        let visit = UITestConditions.element(app, "overview-artifact-visit-questions-create"), edit = UITestConditions.element(app, "overview-metrics-edit"), overview = app.buttons.matching(identifier: "navigation-tab-overview").firstMatch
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
        OverviewMetricGeometryConditions.logRotation(app, phase: "before", testCase: self)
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
                OverviewMetricGeometryConditions.logRotation(app, phase: "sample-\(samples)", testCase: self)
            }
            return frame.width > frame.height && abs(frame.width - portraitFrame.width) > 0.5
        }, object: nil)
        // This provisional diagnostic budget is not a rotation timing guarantee; synchronous AX reads may exceed it.
        let rotationResult = XCTWaiter.wait(for: [landscape], timeout: 10)
        let elapsed = ProcessInfo.processInfo.systemUptime - observationStarted
        print("OROT_HOME_ROTATION_END result=\(rotationResult.rawValue) elapsedSeconds=\(elapsed) samples=\(samples) device=\(XCUIDevice.shared.orientation.rawValue) lastApp=\(lastFrame)")
        OverviewMetricGeometryConditions.logRotation(app, phase: "end", testCase: self)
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

    /// First-two slots use the admitted grid, not a diagonal or a wrapped approximation.
    private static func cardPrecedes(_ first: CGRect, _ second: CGRect, grid: CGRect, paired: Bool, rightToLeft: Bool) -> Bool {
        let width = paired ? (grid.width - 14) / 2 : grid.width, (leading, trailing) = paired && rightToLeft ? (second, first) : (first, second)
        let start = CGRect(x: grid.minX, y: grid.minY, width: width, height: leading.height), end = CGRect(x: paired ? grid.maxX - width : grid.minX, y: paired ? grid.minY : grid.minY + leading.height + 16, width: width, height: trailing.height)
        return FormScrollGeometry.valid(grid) && max(first.maxY, second.maxY) <= grid.maxY + 1 &&
            FormScrollGeometry.stableStageFrame(leading, start) && FormScrollGeometry.stableStageFrame(trailing, end)
    }

    @MainActor
    private func checkWidgetSlots(_ app: XCUIApplication, prior: (width: CGFloat, paired: Bool)?) throws -> (width: CGFloat, paired: Bool) {
        let nodes = app.descendants(matching: .any)
        let heartQuery = nodes.matching(identifier: "overview-heart-panel"), sleepQuery = nodes.matching(identifier: "overview-metric-sleep")
        let grid = UITestConditions.element(app, "overview-metric-grid")
        let rtl = NSParagraphStyle.defaultWritingDirection(forLanguage: Self.fixtureLanguage) == .rightToLeft
        let layout = try prior ?? dragHeartCardBeforeSleep(app, heart: heartQuery.firstMatch, sleep: sleepQuery.firstMatch, grid: grid)
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard grid.exists, heartQuery.count == 1, sleepQuery.count == 1 else { return false }
            let measured = grid.frame
            return abs(measured.width - layout.width) <= 1 &&
                Self.cardPrecedes(heartQuery.firstMatch.frame, sleepQuery.firstMatch.frame, grid: measured, paired: layout.paired, rightToLeft: rtl)
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [settled]), .completed, "Heart keeps the leading slot after drop and relaunch")
        return layout
    }

    @MainActor
    private func dragHeartCardBeforeSleep(_ app: XCUIApplication, heart: XCUIElement, sleep: XCUIElement, grid: XCUIElement) throws -> (width: CGFloat, paired: Bool) {
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        XCTAssertEqual(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "overview-widget-drag-")).count, 0)
        OverviewMetricScrollUITestConditions.revealCard(heart, in: app, homeScroll: scroll, navigationOcclusion: navigation.toolbar)
        OverviewMetricGeometryConditions.verify(app, testCase: self)
        let layout: (width: CGFloat, paired: Bool) = (grid.frame.width, abs(sleep.frame.minY - heart.frame.minY) <= 1)
        let frame = app.frame, origin = app.coordinate(withNormalizedOffset: .zero), reading = scroll.scrollViews.firstMatch.frame.intersection(UITestConditions.element(app, "navigation-content-region").frame)
        let visible = CGRect(x: reading.minX + 16, y: reading.minY + 20, width: reading.width - 32, height: min(reading.maxY, UITestConditions.element(app, "conversation-floating-composer-overlay").frame.minY) - reading.minY - 34)
        let from = heart.frame.intersection(visible), to = sleep.frame.intersection(visible)
        XCTAssertGreaterThan(min(from.width, from.height, to.width, to.height), 36, "A body-to-body drag needs both visible cards")
        let pickup = origin.withOffset(CGVector(dx: from.minX + from.width * 0.30 - frame.minX, dy: from.minY + 22 - frame.minY))
        let drop = origin.withOffset(CGVector(dx: to.midX - frame.minX, dy: to.midY - frame.minY))
        XCTContext.runActivity(named: "Whole widget body: hold, continuous drag, dwell and release") { _ in
            pickup.press(forDuration: 0.65, thenDragTo: drop, withVelocity: .slow, thenHoldForDuration: 0.50)
        }
        return layout
    }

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
        XCTAssertTrue(!(navigation.toolbar.frame.height > navigation.toolbar.frame.width) || page.frame.maxX <= navigation.toolbar.frame.minX + 1, "Overview content must stay outside the measured right navigation lane")
    }
}
