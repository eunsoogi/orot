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
            assertWindowAppearance(scheme, in: app)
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
    func testDisplayModeSystemFollowsDeviceAcrossColdRelaunch() async throws {
        let originalScheme = try XCTUnwrap(ProcessInfo.processInfo.environment["OROT_IOS_SYSTEM_APPEARANCE_BASELINE"])
        XCTAssertTrue(["light", "dark"].contains(originalScheme))
        let changedScheme = originalScheme == "dark" ? "light" : "dark"
        let app = XCUIApplication()
        app.launchArguments = displayModeArguments() + AppearanceUITestConditions.observationArguments
            + ["-OROT_TEST_OBSERVE_SYSTEM_APPEARANCE", "YES"]
        defer { app.terminate() }
        app.launch()
        try openDisplayMode(app)
        chooseDisplayMode("다크 모드", in: app)
        chooseDisplayMode("시스템", in: app)
        assertWindowAppearance(originalScheme, in: app, observingSystem: true)

        try await changeSystemDisplayAppearance("change-system-appearance", to: changedScheme, in: app)
        assertDisplayMode("시스템", in: app)

        app.terminate()
        app.launch()
        assertWindowAppearance(changedScheme, in: app, observingSystem: true)
        try openDisplayMode(app)
        assertDisplayMode("시스템", in: app)
        try await changeSystemDisplayAppearance("restore-system-appearance", to: originalScheme, in: app)
        assertDisplayMode("시스템", in: app)
    }

    @MainActor
    private func changeSystemDisplayAppearance(_ stage: String, to scheme: String, in app: XCUIApplication) async throws {
        XCTAssertEqual(app.state, .runningForeground)
        try await requestHostFixtureBoundary(stage)
        assertWindowAppearance(scheme, in: app, observingSystem: true)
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
    private func assertWindowAppearance(_ expected: String, in app: XCUIApplication, observingSystem: Bool = false) {
        let marker = app.staticTexts["application-appearance-refresh"]
        let expectedStyle = expected == "dark" ? 2 : 1
        let expectedOverride = observingSystem ? 0 : expectedStyle
        var lastObservation: String?
        // The passive receipt pairs the real RN subscription with UIKit's current window and override.
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            lastObservation = (try? marker.snapshot())?.label
            guard let label = lastObservation,
                  let observation = AppearanceUITestConditions.decodeObservation(label)
            else { return false }
            return observation.status == "refreshed" && observation.command == "none" && observation.appliedCount == 0 &&
                (!observingSystem || observation.strategy == "system-trait-observation") &&
                observation.applicationScheme == expected && observation.windowStyle == expectedStyle &&
                observation.overrideStyle == expectedOverride && observation.originalOverrideStyle == expectedOverride
        }, object: nil)
        let result = UITestConditions.wait(for: [ready], on: [marker])
        if observingSystem {
            let attachment = XCTAttachment(string: lastObservation ?? "unavailable")
            attachment.name = "system-window-appearance-\(expected)"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        XCTAssertEqual(result, .completed,
                       "Expected window and application scheme \(expected). Last observation: \(lastObservation ?? "unavailable")")
    }
}
