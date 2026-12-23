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

    /// Two columns need the inner display. XCUITest can neither open a Duo Simulator nor rotate an open one. Open it in Device Hub
    /// before this case, and rotate it there once when the case prints `OROT_DUO_ROTATE`. A closed Duo is a failure and not a pass.
    func testWidgetDragsFollowColumnsOnOpenDuo() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        try launch(app)
        let window = app.windows.firstMatch.frame.size
        // The outer display is 466 points wide and the inner one 669, so only the app's real window proves the display.
        XCTAssertGreaterThanOrEqual(min(window.width, window.height), 650, "Open this Duo in Device Hub first. window=\(window)")
        // On an open Duo Simulator (iOS 27.1), VoiceOver follows neither touches nor its own next-item command, even in Settings.
        // OverviewDuoUITests moves the cards with VoiceOver on an iPhone and on a closed Duo.
        let layout = try Drag.checkWidgetSlots(app, prior: nil, fixtureLanguage: "en", voiceOver: false, testCase: self)
        XCTAssertTrue(layout.paired, "An open Duo must show two columns at \(window)")
        Drag.capture(app, name: window.width > window.height ? "open-duo-landscape" : "open-duo-portrait", testCase: self)

        // The page stays open while the host turns the device, and the next drag uses the new layout.
        let landscape = window.width < window.height
        print("OROT_DUO_ROTATE \(landscape ? "landscape" : "portrait")")
        let turned = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let size = app.windows.firstMatch.frame.size
            return min(size.width, size.height) >= 650 && (size.width > size.height) == landscape
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [turned], timeout: 150), .completed, "Rotate this Duo in Device Hub. window=\(app.windows.firstMatch.frame)")
        Slots.assertOrder(app, ["heartRate", "sleep"])
        try Slots.drop(app, "sleep", onto: "heartRate", expected: ["sleep", "heartRate"], testCase: self)

        app.terminate()
        try launch(app)
        Drag.waitForObserver(app)
        Slots.assertOrder(app, ["sleep", "heartRate"])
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
}
