import XCTest

extension RootNavigationUITests {
    /// Measure and activate the real React controls in the expanded contextual rail.
    @MainActor
    func testExpandedReactProviderRailKeepsBackAboveSave() throws {
        let app = XCUIApplication()
        defer {
            app.terminate()
            XCUIDevice.shared.orientation = .portrait
        }
        XCUIDevice.shared.orientation = .landscapeLeft
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "settings-provider-layout",
            "-OROT_TEST_REACT_NAVIGATION_RAIL", "YES",
            "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        NavigationUITestConditions.route(app, markers: ["settings-title"])
        tap(app, "settings-open-provider")
        NavigationUITestConditions.route(app, markers: ["settings-provider-screen"])

        let rail = UITestConditions.element(app, "react-navigation-right-rail")
        let landscapeRail = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.frame.width > app.frame.height && rail.exists && rail.frame.height > rail.frame.width
        }, object: nil)
        let expanded = UITestConditions.wait(for: [landscapeRail])
        capture(app, "settings-provider-react-rail")
        XCTAssertEqual(expanded, .completed, app.debugDescription)
        guard expanded == .completed else { return }

        let option = UITestConditions.element(app, "provider-option-0")
        XCTAssertTrue(option.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(option, in: app, scrollID: "settings-provider-screen")
        XCTAssertTrue(option.isHittable && option.isEnabled, app.debugDescription)
        option.tap()
        XCTAssertTrue(option.isSelected, app.debugDescription)
        let back = app.buttons["navigation-back"]
        let save = app.buttons["provider-selection-confirm"]
        XCTAssertTrue(back.waitForAppearance() && save.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(UITestConditions.element(app, "react-navigation-page-action-surface").exists, app.debugDescription)
        XCTAssertEqual(app.buttons.matching(identifier: "navigation-back").count, 1)
        XCTAssertEqual(app.buttons.matching(identifier: "provider-selection-confirm").count, 1)

        let safe = try NavigationUITestConditions.safeArea(app, testCase: self)
        let backFrame = back.frame, saveFrame = save.frame, railFrame = rail.frame
        for control in [back, save] {
            XCTAssertTrue(control.isEnabled && control.isHittable, app.debugDescription)
            XCTAssertGreaterThanOrEqual(control.frame.width, 44)
            XCTAssertGreaterThanOrEqual(control.frame.height, 44)
            XCTAssertTrue(railFrame.insetBy(dx: -1, dy: -1).contains(control.frame), app.debugDescription)
        }
        // The full window's safe top plus the shared 4-point rail gap anchors Back.
        XCTAssertEqual(backFrame.minY, safe.frame.minY + safe.top + 4, accuracy: 1)
        XCTAssertEqual(railFrame.maxX, app.frame.maxX, accuracy: 1)
        XCTAssertGreaterThan(backFrame.minX, app.frame.midX)
        XCTAssertEqual(backFrame.maxX, saveFrame.maxX, accuracy: 1)
        XCTAssertLessThanOrEqual(backFrame.maxY, saveFrame.minY)
        capture(app, "settings-provider-react-back-and-save")

        save.tap()
        XCTAssertTrue(app.buttons["inference-disclosure-allow"].waitForAppearance(), app.debugDescription)
        tap(app, "inference-disclosure-cancel")
        NavigationUITestConditions.route(app, markers: ["settings-provider-screen"])
        XCTAssertTrue(back.isHittable, app.debugDescription)
        back.tap()
        let discard = app.alerts["저장하지 않은 내용이 있어요"].buttons["내용 버리고 나가기"]
        XCTAssertTrue(discard.waitForAppearance(), app.debugDescription)
        discard.tap()
        NavigationUITestConditions.route(app, markers: ["settings-title"])
        XCTAssertTrue(app.staticTexts["Synthetic current provider"].exists, app.debugDescription)
    }

    /// Exercises the production model settings route without fabricating availability or saving a provider choice.
    @MainActor
    func testProviderSelectionOverlayKeepsUnavailableProviderDisabledAcrossMeasuredDuoReflow() throws {
        let app = XCUIApplication()
        defer {
            app.terminate()
            XCUIDevice.shared.orientation = .portrait
        }

        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_TEST_UI_GEOMETRY", "YES",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])
        tap(app, "ai-feature-select-provider")
        NavigationUITestConditions.route(app, markers: ["settings-provider-screen"])
        try verifyProviderSelectionLayout(app)

        let portraitWidth = app.frame.width
        XCUIDevice.shared.orientation = .landscapeLeft
        let landscape = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let frame = app.frame
            return frame.width > frame.height && abs(frame.width - portraitWidth) > 0.5
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [landscape]), .completed, app.debugDescription)
        NavigationUITestConditions.route(app, markers: ["settings-provider-screen"])
        try verifyProviderSelectionLayout(app)
        capture(app, "provider-selection-duo-landscape")

        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-tab-conversation").control.isSelected)
    }

    /// Keeps both provider groups and the disabled action inside the native content region.
    @MainActor
    private func verifyProviderSelectionLayout(_ app: XCUIApplication) throws {
        let prefix = "settings-provider-panels"
        let primary = UITestConditions.element(app, "settings-provider-local-panel")
        let secondary = UITestConditions.element(app, "settings-provider-connected-panel")
        let host = UITestConditions.element(app, "\(prefix)-host")
        XCTAssertTrue(primary.waitForAppearance() && secondary.waitForAppearance() && host.waitForAppearance(), app.debugDescription)

        let capabilities = UITestConditions.element(app, "provider-option-0-capabilities")
        XCTAssertTrue(capabilities.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(capabilities, in: app, scrollID: "settings-provider-screen")
        XCTAssertTrue(capabilities.isHittable, app.debugDescription)
        let unavailableOption = UITestConditions.element(app, "provider-option-0")
        XCTAssertFalse(unavailableOption.isEnabled, "The core test fixture reports Apple Intelligence as unavailable")
        XCTAssertFalse(unavailableOption.isSelected, "An unavailable provider cannot become selected")
        XCTAssertTrue(app.staticTexts["이 기기에서는 Apple Intelligence를 사용할 수 없어요."].exists, app.debugDescription)

        let primaryFrame = primary.frame
        let secondaryFrame = secondary.frame
        XCTAssertTrue(host.frame.insetBy(dx: -1, dy: -1).contains(primaryFrame))
        XCTAssertTrue(host.frame.insetBy(dx: -1, dy: -1).contains(secondaryFrame))
        let stacked = abs(primaryFrame.minX - secondaryFrame.minX) <= 1 && primaryFrame.maxY <= secondaryFrame.minY + 1
        XCTAssertTrue(stacked, "Provider sections must share one vertical page")

        let footer = UITestConditions.element(app, "provider-selection-footer")
        FormUITestConditions.reveal(footer, in: app, scrollID: "settings-provider-screen")
        XCTAssertTrue(footer.exists && footer.isHittable, app.debugDescription)
        let disabledAction = UITestConditions.element(app, "provider-selection-confirm")
        XCTAssertTrue(disabledAction.exists && !disabledAction.isEnabled, app.debugDescription)

        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        if navigation.toolbar.frame.height > navigation.toolbar.frame.width {
            XCTAssertLessThanOrEqual(max(primaryFrame.maxX, secondaryFrame.maxX), navigation.toolbar.frame.minX + 1)
            XCTAssertLessThanOrEqual(footer.frame.maxX, navigation.toolbar.frame.minX + 1)
        }
    }
}
