import XCTest

extension RootNavigationUITests {
    /// Permissions and Sync owns one native scroller and no legacy Health Data cards.
    @MainActor
    func verifyAnthropicUsageLayout(_ app: XCUIApplication) throws {
        tap(app, "settings-external-provider-anthropic-api")
        NavigationUITestConditions.route(app, markers: ["settings-api-account-screen"])
        verifyAnthropicUsageCard(app, stage: "anthropic-usage-default")
        tap(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["settings-external-provider-list"])
    }

    /// Relaunches the synthetic account at the largest text size and rereads the same guidance lines.
    @MainActor
    func verifyAnthropicLargeTextGuidance(_ app: XCUIApplication) {
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        NavigationUITestConditions.route(app, markers: ["settings-title"])
        tap(app, "settings-open-accounts")
        tap(app, "settings-external-provider-anthropic-api")
        NavigationUITestConditions.route(app, markers: ["settings-api-account-screen"])
        let screen = UITestConditions.element(app, "settings-api-account-screen")
        verifyAnthropicKeyGuidance(app, screen: screen, stage: "anthropic-usage-large-text")
    }

    /// Checks compact and Duo spacing of the connected Anthropic usage card and Korean scope guidance.
    @MainActor
    private func verifyAnthropicUsageCard(_ app: XCUIApplication, stage: String) {
        let screen = UITestConditions.element(app, "settings-api-account-screen")
        let card = UITestConditions.element(app, "provider-usage-card")
        let usageLink = UITestConditions.element(app, "provider-usage-official")
        let creditsLink = UITestConditions.element(app, "provider-usage-official-credits")
        XCTAssertTrue(card.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(usageLink.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(creditsLink.waitForAppearance(), app.debugDescription)
        verifyReportedCostStates(app, screen: screen, card: card, stage: stage)

        FormUITestConditions.reveal(creditsLink, in: app, scroll: screen)
        // Keep the rendered card even when a measurement below fails.
        capture(app, stage + "-card")
        XCTAssertEqual(usageLink.elementType, .link)
        XCTAssertEqual(creditsLink.elementType, .link)
        XCTAssertFalse(usageLink.label.isEmpty)
        XCTAssertFalse(creditsLink.label.isEmpty)
        XCTAssertTrue(usageLink.isHittable, app.debugDescription)
        XCTAssertTrue(creditsLink.isHittable, app.debugDescription)
        XCTAssertGreaterThanOrEqual(usageLink.frame.height, 44)
        XCTAssertGreaterThanOrEqual(creditsLink.frame.height, 44)
        XCTAssertGreaterThanOrEqual(usageLink.frame.width, 44)
        XCTAssertGreaterThanOrEqual(creditsLink.frame.width, 44)
        // Adjacent 44pt targets sit flush without an extra card gap or excessive bottom padding.
        XCTAssertEqual(creditsLink.frame.minY - usageLink.frame.maxY, 0, accuracy: 2)
        XCTAssertLessThanOrEqual(card.frame.maxY - creditsLink.frame.maxY, 12)

        verifyAnthropicKeyGuidance(app, screen: screen, stage: stage)
    }

    /// Each guidance line is its own text element, in visual order and inside the page width.
    @MainActor
    private func verifyAnthropicKeyGuidance(_ app: XCUIApplication, screen: XCUIElement, stage: String) {
        let notices = app.staticTexts.matching(identifier: "anthropic-api-notice")
        XCTAssertEqual(notices.count, 4, app.debugDescription)
        let labels = notices.allElementsBoundByIndex.map(\.label)
        XCTAssertEqual(labels.map { $0.contains("Linked account") }, [false, true, false, false], "\(labels)")
        XCTAssertEqual(labels.map { $0.contains("Scope") }, [false, false, true, false], "\(labels)")
        for index in labels.indices {
            let notice = notices.element(boundBy: index)
            if notice.frame.height > screen.frame.height / 2 {
                // Accessibility XXXL guidance can be taller than the visible area, so scroll until
                // part of it shows instead of requiring the full text block to fit at once.
                for _ in 0 ..< 12 where !notice.frame.intersects(screen.frame) {
                    screen.swipeUp()
                }
                XCTAssertTrue(notice.frame.intersects(screen.frame), app.debugDescription)
            } else {
                FormUITestConditions.reveal(notice, in: app, scroll: screen, windowResolver: {
                    self.guidanceWindow(app, screen: screen, label: labels[index])
                })
            }
            let frame = notice.frame
            XCTAssertGreaterThanOrEqual(frame.minX, screen.frame.minX)
            XCTAssertLessThanOrEqual(frame.maxX, screen.frame.maxX)
            if index > 0 {
                // Both frames are read at one scroll position; lines must not overlap.
                XCTAssertGreaterThanOrEqual(frame.minY, notices.element(boundBy: index - 1).frame.maxY)
            }
            XCTAssertFalse(notice.label.contains("Organization으로 선택"), notice.label)
            capture(app, stage + "-guidance-\(index + 1)")
        }
    }

    /// Guidance lines share one identifier, so an identifier alone cannot tell which line a window owns.
    /// The page must have one owning window, and exactly one line with this text must exist, inside that window.
    @MainActor
    private func guidanceWindow(_ app: XCUIApplication, screen: XCUIElement, label: String) -> XCUIElement? {
        guard let window = FormWindowOwnership.resolve(app, scroll: screen, target: screen) else { return nil }
        let line = NSPredicate(format: "identifier == %@ AND label == %@", "anthropic-api-notice", label)
        let total = app.descendants(matching: .any).matching(line).count
        let owned = window.descendants(matching: .any).matching(line).count
        guard total == 1, owned == 1 else {
            XCTFail("Guidance line ownership unavailable: total=\(total), owned=\(owned), label=\(label)")
            return nil
        }
        return window
    }

    /// The synthetic provider reports a cost, then fails, then stays open. The earlier cost must stay beside both later states.
    @MainActor
    private func verifyReportedCostStates(_ app: XCUIApplication, screen: XCUIElement, card: XCUIElement, stage: String) {
        let state = UITestConditions.element(app, "provider-reported-usage-state")
        let cost = UITestConditions.element(app, "provider-reported-usage-cost")
        let earlier = UITestConditions.element(app, "provider-reported-usage-earlier")
        let action = UITestConditions.element(app, "provider-reported-usage-refresh")
        func verify(_ texts: [XCUIElement], action label: String, name: String) {
            UITestConditions.value(action, equals: label)
            FormUITestConditions.reveal(action, in: app, scroll: screen)
            capture(app, stage + name)
            XCTAssertGreaterThanOrEqual(min(action.frame.height, action.frame.width), 44)
            for element in texts + [action] {
                XCTAssertGreaterThanOrEqual(element.frame.minX, card.frame.minX - 1)
                XCTAssertLessThanOrEqual(element.frame.maxX, card.frame.maxX + 1)
            }
            // Separate elements in reading order, without overlap, above the action.
            for (upper, lower) in zip(texts, texts.dropFirst() + [action]) {
                XCTAssertLessThanOrEqual(upper.frame.maxY, lower.frame.minY + 1)
            }
        }

        UITestConditions.value(state, equals: "아직 실제 비용을 확인하지 않았어요.")
        XCTAssertFalse(cost.exists)
        verify([state], action: "실제 비용 확인", name: "-cost-not-checked")
        action.tap()
        UITestConditions.value(cost, equals: "크레딧 적용 전 비용 USD 12345.67000000")
        verify([cost], action: "실제 비용 다시 확인", name: "-cost-reported")
        XCTAssertFalse(state.exists || earlier.exists, app.debugDescription)
        action.tap()
        UITestConditions.value(state, equals: "실제 비용을 불러오지 못했어요.")
        XCTAssertEqual(cost.label, "크레딧 적용 전 비용 USD 12345.67000000")
        UITestConditions.value(earlier, equals: "위 비용은 이전에 확인한 값이에요.")
        verify([cost, state, earlier], action: "실제 비용 다시 확인", name: "-cost-kept-after-failure")
        action.tap()
        UITestConditions.value(state, equals: "실제 비용을 확인하고 있어요.")
        XCTAssertFalse(earlier.exists || action.isEnabled, app.debugDescription)
        verify([cost, state], action: "실제 비용 다시 확인", name: "-cost-checking-again")
    }

    @MainActor
    func verifyHealthDataStatusViewport(_ app: XCUIApplication) throws {
        let page = UITestConditions.element(app, "settings-permissions-and-sync-scroll")
        XCTAssertTrue(page.exists && !page.frame.isEmpty)
        // React Native's tagged container wraps the native scrolling element.
        XCTAssertEqual(page.descendants(matching: .scrollView).count, 1, "Permissions and Sync uses one native scrolling page")
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["settings-permissions-and-sync-scroll"], name: "settings-health-data-boundary", testCase: self)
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
        capture(app, "settings-large-text-sync-revealed")

        // App information is static: capture its actual rendering without asserting an action.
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
        // The attachment still needs visual review; accessibility frames alone cannot establish rendered text.
        capture(app, "settings-large-text-app-info-revealed")

        let accounts = UITestConditions.element(app, "settings-open-accounts")
        FormUITestConditions.reveal(accounts, in: app, scrollID: "navigation-route-scroll")
        accounts.tap()
        NavigationUITestConditions.route(app, markers: ["settings-external-provider-list"])
        tap(app, "settings-external-provider-anthropic-api")
        NavigationUITestConditions.route(app, markers: ["settings-api-account-screen"])
        verifyAnthropicUsageCard(app, stage: "anthropic-usage-large")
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
        XCTAssertTrue(UITestConditions.element(app, "settings-open-privacy-consent").isHittable)
        capture(app, "settings-duo-portrait-large-text")
    }
}
