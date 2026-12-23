import XCTest

/// Whole-card drags that the two-card reading journey cannot show. Every case uses synthetic records.
@MainActor
final class OverviewWidgetDragUITests: OrotFailFastTestCase {
    private typealias Drag = OverviewWidgetDragUITestConditions
    private typealias Slots = OverviewWidgetSlotUITestConditions

    /// Middle slot, two fingers, edge scrolling, a UIKit cancel and the order after a new process.
    /// Reduce Motion has no XCUITest control. Turn it on in the device first and run this again; each receipt records it.
    func testThreeWidgetDragsKeepMiddleSlotEdgeScrollAndCancellation() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        XCUIDevice.shared.orientation = .portrait
        try launch(app)
        try addThirdWidget(app)
        Drag.waitForObserver(app, cards: 3)
        let added = ["sleep", "heartRate", "bodyMass"], middle = ["heartRate", "sleep", "bodyMass"]
        Slots.assertOrder(app, added)

        try Slots.pinch(app, choice: "heartRate", order: added)
        // Slot 2 of 3 from both directions, with the third card in place.
        try Slots.drop(app, "sleep", onto: "heartRate", expected: middle, testCase: self)
        try Slots.drop(app, "heartRate", onto: "sleep", expected: added, testCase: self)
        try Slots.drop(app, "sleep", onto: "heartRate", expected: middle, testCase: self)
        try Slots.scrollAtTopEdge(app, choice: "sleep", order: middle, testCase: self)

        app.terminate()
        try launch(app, ["-OROT_TEST_OVERVIEW_WIDGET_CANCEL_HOLD", "YES"])
        Drag.waitForObserver(app, cards: 3)
        Slots.assertOrder(app, middle)
        try Slots.cancel(app, "sleep", over: "heartRate", order: middle, testCase: self)

        app.terminate()
        try launch(app)
        Drag.waitForObserver(app, cards: 3)
        Slots.assertOrder(app, middle)
    }

    /// Two columns and both orientations need the inner display, so a closed Duo is a failure and not a pass.
    func testWidgetDragsFollowColumnsOnOpenDuo() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        openDuo()
        defer { UITestConditions.terminateStandaloneApp(app) }
        try launch(app)
        requireInnerWindow(app, landscape: false)
        let layout = try Drag.checkWidgetSlots(app, prior: nil, fixtureLanguage: "en", testCase: self)
        XCTAssertTrue(layout.paired, "An open Duo must show two columns at \(app.frame)")
        app.terminate()

        XCUIDevice.shared.orientation = .landscapeLeft
        try launch(app)
        requireInnerWindow(app, landscape: true)
        Drag.waitForObserver(app)
        Slots.assertOrder(app, ["heartRate", "sleep"])
        try Slots.drop(app, "sleep", onto: "heartRate", expected: ["sleep", "heartRate"], testCase: self)
    }

    private func launch(_ app: XCUIApplication, _ extra: [String] = []) throws {
        app.launchArguments = [
            "-OROT_E2E_PROBE", "medical-appointment-app-navigation", "-OROT_HOME_CONVERSATION_VISIT", "YES",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-OROT_TEST_OVERVIEW_WIDGET_OBSERVATION", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryLarge",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ] + extra
        app.launch()
        try RoutesAppearanceUITestConditions.prepare(app)
        Slots.assertHeartReading(app)
    }

    /// Weight has no saved value here. Its card still owns a slot like any other card.
    private func addThirdWidget(_ app: XCUIApplication) throws {
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        UITestConditions.scrollToAndTap(UITestConditions.element(app, "overview-metrics-edit"), in: scroll)
        NavigationUITestConditions.route(app, markers: ["overview-metric-selection-screen"])
        OverviewMetricScrollUITestConditions.toggleCheckboxAndAssertState(
            app, identifier: "overview-metric-selection-bodyMass", in: scroll,
        )
        UITestConditions.scrollToAndTap(UITestConditions.element(app, "overview-metric-selection-save"), in: scroll)
        NavigationUITestConditions.route(app, markers: ["overview-overview-sections"])
    }

    /// A new Duo Simulator starts closed. The hinge and the orientation go back after the test.
    private func openDuo() {
        addTeardownBlock { @MainActor in XCUIDevice.shared.orientation = .portrait }
        XCUIDevice.shared.orientation = .portrait
        // XCUIHinge is new in Xcode 27.3, the first release with this compiler.
        #if compiler(>=6.4.4)
            guard let hinge = XCUIDevice.shared.hinge else { return }
            let original = hinge.angle
            addTeardownBlock { @MainActor in XCUIDevice.shared.hinge?.angle = original }
            hinge.angle = .pi
        #endif
    }

    /// Only the app's real window proves the display. The outer display is 466 points wide and the inner one 669.
    private func requireInnerWindow(_ app: XCUIApplication, landscape: Bool) {
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let size = app.frame.size
            return min(size.width, size.height) >= 650 && (size.width > size.height) == landscape
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [settled]), .completed,
                       "This needs an open Duo, which Xcode 27.2 cannot unfold. landscape=\(landscape), window=\(app.frame)")
    }
}
