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
            assertRelaunchedAppearance(scheme, in: app)
            capture(app, "display-mode-cold-start-\(scheme)")
            try openDisplayMode(app)
            assertDisplayMode(label, in: app)
            assertApplicationScheme(scheme, in: app)
            capture(app, "display-mode-relaunched-\(scheme)")
        }
        chooseDisplayMode("시스템", in: app)
        // Read the existing device trait so this journey never needs to toggle it.
        switch XCUIDevice.shared.appearance {
        case .light: assertApplicationScheme("light", in: app)
        case .dark: assertApplicationScheme("dark", in: app)
        default: XCTFail("Expected a concrete system appearance after restoring System")
        }
    }

    /// Prove natural system propagation and persisted System on one disposable device.
    @MainActor
    func testDisplayModeSystemFollowsDeviceAcrossColdRelaunch() throws {
        let device = XCUIDevice.shared
        let original = device.appearance
        let originalScheme = try XCTUnwrap(systemDisplayScheme(original))
        let changed: XCUIDevice.Appearance = original == .dark ? .light : .dark
        let changedScheme = try XCTUnwrap(systemDisplayScheme(changed))
        let app = XCUIApplication()
        app.launchArguments = displayModeArguments() + AppearanceUITestConditions.observationArguments
        defer {
            device.appearance = original
            app.terminate()
        }
        app.launch()
        try openDisplayMode(app)
        chooseDisplayMode("다크 모드", in: app)
        chooseDisplayMode("시스템", in: app)
        assertApplicationScheme(originalScheme, in: app)

        changeSystemDisplayAppearance(changed, in: app)
        assertApplicationScheme(changedScheme, in: app)
        assertDisplayMode("시스템", in: app)

        app.terminate()
        app.launch()
        assertRelaunchedAppearance(changedScheme, in: app, expectedOverride: 0)
        try openDisplayMode(app)
        assertDisplayMode("시스템", in: app)
        changeSystemDisplayAppearance(original, in: app)
        assertApplicationScheme(originalScheme, in: app)
        assertDisplayMode("시스템", in: app)
    }

    private func systemDisplayScheme(_ appearance: XCUIDevice.Appearance) -> String? {
        switch appearance {
        case .light: "light"
        case .dark: "dark"
        default: nil
        }
    }

    @MainActor
    private func changeSystemDisplayAppearance(_ appearance: XCUIDevice.Appearance, in app: XCUIApplication) {
        // Use the device trait directly. The test-window refresh command would apply its own override.
        XCTAssertEqual(app.state, .runningForeground)
        XCUIDevice.shared.appearance = appearance
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            XCUIDevice.shared.appearance == appearance
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [changed]), .completed)
        XCTAssertEqual(app.state, .runningForeground)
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

    @MainActor
    private func assertRelaunchedAppearance(_ expected: String, in app: XCUIApplication, expectedOverride: Int? = nil) {
        let marker = app.staticTexts["application-appearance-refresh"]
        let expectedStyle = expected == "dark" ? 2 : 1
        let expectedOverride = expectedOverride ?? expectedStyle
        var lastObservation: String?
        // Sample before interacting with the new process. This receipt measures the ready window, not its first frame.
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            lastObservation = (try? marker.snapshot())?.label
            guard let label = lastObservation,
                  let observation = AppearanceUITestConditions.decodeObservation(label)
            else { return false }
            return observation.status == "refreshed" && observation.command == "none" && observation.appliedCount == 0 &&
                observation.applicationScheme == expected && observation.windowStyle == expectedStyle &&
                observation.overrideStyle == expectedOverride && observation.originalOverrideStyle == expectedOverride
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready]), .completed,
                       "Expected \(expected) before opening Settings. Last observation: \(lastObservation ?? "unavailable")")
    }
}
