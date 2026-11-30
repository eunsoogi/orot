import XCTest

extension RootNavigationUITests {
    /// Isolates explicit choices and persistence from Simulator system-trait propagation.
    @MainActor
    func testDisplayModeExplicitChoicesSurviveColdRelaunch() throws {
        let app = XCUIApplication()
        app.launchArguments = displayModeArguments() + AppearanceUITestConditions.observationArguments
        app.launch()
        defer { app.terminate() }
        try openDisplayMode(app)
        for (label, scheme) in [("라이트 모드", "light"), ("다크 모드", "dark")] {
            chooseDisplayMode(label, in: app)
            assertApplicationScheme(scheme, in: app)
            capture(app, "display-mode-explicit-\(scheme)")
            app.terminate()
            app.launch()
            try openDisplayMode(app)
            assertDisplayMode(label, in: app)
            assertApplicationScheme(scheme, in: app)
            capture(app, "display-mode-relaunched-\(scheme)")
        }
        chooseDisplayMode("시스템", in: app)
    }

    @MainActor
    private func displayModeArguments() -> [String] {
        ["-OROT_TEST_PROFILE", "core", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    }

    @MainActor
    private func openDisplayMode(_ app: XCUIApplication) throws {
        // A fresh owned device must complete the real synthetic assistant setup before Settings.
        try RoutesAppearanceUITestConditions.prepare(app)
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        let row = UITestConditions.element(app, "settings-open-display-mode")
        _ = try XCTUnwrap(FormUITestConditions.reveal(row, in: app, scrollID: "navigation-route-scroll"))
        XCTAssertTrue(row.isHittable, row.debugDescription)
        row.tap()
        NavigationUITestConditions.route(app, markers: ["settings-display-mode-scroll"])
    }

    @MainActor
    private func chooseDisplayMode(_ label: String, in app: XCUIApplication) {
        let option = app.descendants(matching: .any).matching(identifier: label).firstMatch
        XCTAssertTrue(option.exists && option.isHittable, option.debugDescription)
        let systemBefore = XCUIDevice.shared.appearance
        option.tap()
        assertDisplayMode(label, in: app)
        XCTAssertEqual(XCUIDevice.shared.appearance, systemBefore, "An app choice must not change the system setting")
    }

    @MainActor
    private func assertDisplayMode(_ selected: String, in app: XCUIApplication) {
        for label in ["시스템", "라이트 모드", "다크 모드"] {
            let option = app.descendants(matching: .any).matching(identifier: label).firstMatch
            XCTAssertTrue(option.exists, app.debugDescription)
            XCTAssertEqual(UITestConditions.checkboxIsChecked(option), label == selected, option.debugDescription)
        }
    }

    @MainActor
    private func assertApplicationScheme(_ expected: String, in app: XCUIApplication) {
        UITestConditions.value(app.staticTexts["application-appearance-observation"], equals: expected)
    }
}
