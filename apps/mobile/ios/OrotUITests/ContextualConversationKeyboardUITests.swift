import XCTest

extension RootNavigationUITests {
    @MainActor
    func verifyContextualConversationKeyboard() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_PROFILE", "core", "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic", "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES"]
        app.launch()
        defer { app.terminate() }
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        let input = UITestConditions.element(app, "rag-conversation-input")
        XCTAssertTrue(input.waitForAppearance())
        // The composer is docked below the history, so scrolling history cannot reveal its input.
        ConversationComposerDockUITestConditions.assertReachable(input, in: app)
        input.tap()
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(UITestConditions.exists(keyboard), app.debugDescription)
        XCTAssertGreaterThan(keyboard.frame.height, 100)
        XCTAssertTrue(input.isHittable, "The keyboard must not obscure the focused composer")
        XCTAssertLessThanOrEqual(input.frame.maxY, keyboard.frame.minY + 1)
        try NavigationUITestConditions.assertSharedViewport(app, keyboard: keyboard, testCase: self)
        for identifier in ["navigation-tab-records"] {
            let action = try NavigationUITestConditions.navigationAction(app, identifier)
            XCTAssertLessThanOrEqual(action.control.frame.maxY, keyboard.frame.minY + 1, "\(identifier) must remain above the keyboard")
        }
        try NavigationGeometryUITestConditions.captureBoundary(app, navigationID: "navigation-tab-records", name: "conversation-keyboard-native-navigation", testCase: self, requireCurrentNavigation: true)
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        let keyboardDismissed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !keyboard.exists }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [keyboardDismissed], on: [keyboard]), .completed, app.debugDescription)
        try NavigationUITestConditions.assertSharedViewport(app, reclaimsSystemBottom: true, testCase: self)
        try NavigationGeometryUITestConditions.captureBoundary(app, navigationID: "navigation-tab-records", name: "records-after-keyboard-navigation", testCase: self)
    }
}
