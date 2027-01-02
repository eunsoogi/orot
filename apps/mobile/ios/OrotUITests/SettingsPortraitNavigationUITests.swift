import XCTest

extension RootNavigationUITests {
    /// The Anthropic account keeps connection and key-page action without reporting.
    @MainActor
    func verifyAnthropicAccountLayout(_ app: XCUIApplication) throws {
        tap(app, "settings-external-provider-anthropic-api")
        NavigationUITestConditions.route(app, markers: ["settings-api-account-screen"])
        verifyAnthropicAccountCard(app)
        tap(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["settings-external-provider-list"])
    }

    /// Relaunches the synthetic account at the largest text size and checks the same usable key-page action.
    @MainActor
    func verifyAnthropicLargeTextGuidance(_ app: XCUIApplication) {
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        NavigationUITestConditions.route(app, markers: ["settings-title"])
        tap(app, "settings-open-accounts")
        tap(app, "settings-external-provider-anthropic-api")
        NavigationUITestConditions.route(app, markers: ["settings-api-account-screen"])
        let screen = UITestConditions.element(app, "settings-api-account-screen")
        verifyAnthropicKeyGuidance(app, screen: screen)
    }

    /// Checks compact and Duo spacing of the connected Anthropic account card and key-page action.
    @MainActor
    private func verifyAnthropicAccountCard(_ app: XCUIApplication) {
        let screen = UITestConditions.element(app, "settings-api-account-screen")
        let edit = UITestConditions.element(app, "anthropic-api-edit")
        XCTAssertTrue(edit.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(UITestConditions.element(app, "anthropic-api-remove").exists, app.debugDescription)
        for identifier in ["provider-usage-section", "provider-usage-card", "provider-reported-usage-refresh", "provider-usage-official", "provider-usage-official-credits"] {
            XCTAssertFalse(UITestConditions.element(app, identifier).exists, app.debugDescription)
        }
        let keyLink = UITestConditions.element(app, "anthropic-api-key-page")
        XCTAssertTrue(keyLink.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(keyLink, in: app, scroll: screen)
        XCTAssertEqual(keyLink.elementType, .link)
        XCTAssertTrue(keyLink.isHittable, app.debugDescription)
        XCTAssertGreaterThanOrEqual(min(keyLink.frame.height, keyLink.frame.width), 44)
        XCTAssertFalse(keyLink.label.isEmpty)

        verifyAnthropicKeyGuidance(app, screen: screen)
    }

    /// Account settings show the link and controls without redundant provider notices.
    @MainActor
    private func verifyAnthropicKeyGuidance(_ app: XCUIApplication, screen: XCUIElement) {
        for kind in ["recipient", "unsupported", "notice", "billing"] {
            XCTAssertFalse(UITestConditions.element(app, "anthropic-api-\(kind)").exists, app.debugDescription)
        }
        let keyLink = UITestConditions.element(app, "anthropic-api-key-page")
        XCTAssertTrue(keyLink.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(keyLink, in: app, scroll: screen)
        XCTAssertEqual(keyLink.elementType, .link)
        XCTAssertTrue(keyLink.isHittable, app.debugDescription)
        XCTAssertGreaterThanOrEqual(min(keyLink.frame.height, keyLink.frame.width), 44)
        XCTAssertGreaterThanOrEqual(keyLink.frame.minX, screen.frame.minX)
        XCTAssertLessThanOrEqual(keyLink.frame.maxX, screen.frame.maxX)
    }

    @MainActor
    func verifyHealthDataStatusViewport(_ app: XCUIApplication) throws {
        let page = UITestConditions.element(app, "settings-permissions-and-sync-scroll")
        XCTAssertTrue(page.exists && !page.frame.isEmpty)
        // React Native's tagged container wraps the native scrolling element.
        XCTAssertEqual(page.descendants(matching: .scrollView).count, 1, "Permissions and Sync uses one native scrolling page")
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["settings-permissions-and-sync-scroll"], testCase: self)
        for identifier in ["health-data-connection-status", "health-data-permission-status", "health-data-last-sync-status", "health-data-save"] {
            XCTAssertFalse(UITestConditions.element(app, identifier).exists)
        }
        XCTAssertTrue(UITestConditions.element(app, "privacy-health-information").exists)
    }

    /// Uses XCTest's target-based reveal to observe large-text reachability without a repeated drag journey.
    @MainActor
    func testSettingsLargeTextTargetsRemainReachableBesideDuoRail() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "settings-accounts-layout",
            "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { app.terminate() }
        NavigationUITestConditions.route(app, markers: ["settings-title"])

        let sync = app.buttons.matching(identifier: "settings-open-permissions-and-sync")
        XCTAssertEqual(sync.count, 1, "The fixture must expose one sync status action")
        let target = sync.firstMatch
        XCTAssertTrue(target.exists)
        // This fixture's sync callback is a no-op; a tap cannot start synchronization.
        target.tap()
        XCTAssertTrue(target.isHittable, "The revealed action must have a native hit point")
        let viewport = UITestConditions.element(app, "navigation-route-scroll")
        let rail = try NavigationUITestConditions.navigationAction(app, "navigation-tab-settings").toolbar
        let frame = target.frame
        XCTAssertTrue(viewport.exists && frame.intersects(viewport.frame))
        XCTAssertGreaterThanOrEqual(frame.width, 44)
        XCTAssertGreaterThanOrEqual(frame.height, 44)
        XCTAssertGreaterThan(rail.frame.height, rail.frame.width, "This observation requires the Duo rail")
        XCTAssertLessThanOrEqual(frame.maxX, rail.frame.minX)

        // App information is static: check its frames without asserting an action.
        let info = UITestConditions.element(app, "settings-app-info")
        XCTAssertTrue(info.exists)
        info.tap()
        let infoFrame = info.frame
        XCTAssertTrue(infoFrame.intersects(viewport.frame))
        XCTAssertLessThanOrEqual(infoFrame.maxX, rail.frame.minX)
        let infoText = app.staticTexts.matching(identifier: "settings-app-info-text")
        guard infoText.count == 1 else {
            XCTFail("Expected exactly one app information text, found \(infoText.count)")
            return
        }
        let textFrame = infoText.element(boundBy: 0).frame
        XCTAssertTrue(infoFrame.intersects(textFrame))
        XCTAssertTrue(viewport.frame.contains(textFrame), "The app information text must fit in the visible viewport")

        let accounts = UITestConditions.element(app, "settings-open-accounts")
        FormUITestConditions.reveal(accounts, in: app, scrollID: "navigation-route-scroll")
        accounts.tap()
        NavigationUITestConditions.route(app, markers: ["settings-external-provider-list"])
        tap(app, "settings-external-provider-anthropic-api")
        NavigationUITestConditions.route(app, markers: ["settings-api-account-screen"])
        verifyAnthropicAccountCard(app)
    }

    /// Preserves the Settings panel and accessibility checks when rotation is unavailable.
    @MainActor
    func testSettingsPortraitLayoutAndLargeText() throws {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        defer { app.terminate() }
        let arguments = ["-OROT_TEST_PROFILE", "core", "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launchArguments = arguments + ViewportObservation.arguments
        app.launch()
        try RoutesAppearanceUITestConditions.prepare(app)
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        try ViewportObservation.openSettings(app, testCase: self)
        let regularTitleHeight = UITestConditions.element(app, "settings-title").frame.height
        try verifySettingsPanels(app)
        FormUITestConditions.reveal(UITestConditions.element(app, "settings-open-permissions-and-sync"), in: app, scrollID: "navigation-route-scroll")
        tap(app, "settings-open-permissions-and-sync")
        NavigationUITestConditions.route(app, markers: ["settings-permissions-and-sync-title"])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["settings-title"])
        XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-tab-settings").control.isSelected)
        app.terminate()
        app.launchArguments = arguments + ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        XCTAssertGreaterThan(UITestConditions.element(app, "settings-title").frame.height, regularTitleHeight)
        try verifySettingsPanels(app, expectsStacked: true)
        try NavigationUITestConditions.scrollToBottom(app, "navigation-route-scroll")
        XCTAssertTrue(UITestConditions.element(app, "settings-open-privacy-policy").isHittable)
    }
}
