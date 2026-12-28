import XCTest

/// Checks the synthetic logged-out account card without authenticating a real account.
final class ProviderCatalogAccountUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testAccountActionStaysAccessibleAndCenteredWithLargeText() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "provider-selection",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { app.terminate() }

        let syntheticLogin = UITestConditions.element(app, "provider-selection-auth-cancel")
        XCTAssertTrue(syntheticLogin.waitForAppearance(), app.debugDescription)
        guard FormUITestConditions.reveal(syntheticLogin, in: app, scrollID: "provider-selection-fixture-controls") != nil else { return }
        syntheticLogin.tap()

        let screen = UITestConditions.element(app, "provider-selection-screen")
        let card = UITestConditions.element(app, "chatgpt-account-setup")
        let details = UITestConditions.element(app, "chatgpt-account-details")
        let action = UITestConditions.element(app, "chatgpt-account-action")
        XCTAssertTrue(action.waitForAppearance(), app.debugDescription)
        let ready = NSPredicate { _, _ in action.exists && action.isEnabled && !action.frame.isEmpty }
        XCTAssertEqual(UITestConditions.wait(for: [XCTNSPredicateExpectation(predicate: ready, object: nil)]), .completed, app.debugDescription)
        FormUITestConditions.reveal(action, in: app, scroll: screen)

        XCTAssertTrue(action.isHittable, app.debugDescription)
        XCTAssertEqual(action.elementType, .button)
        XCTAssertEqual(action.label, "ChatGPT 로그인")
        XCTAssertFalse(app.staticTexts["ChatGPT 로그인"].exists, app.debugDescription)
        XCTAssertGreaterThan(details.frame.height, 44, "Large account copy must grow naturally")
        XCTAssertGreaterThanOrEqual(action.frame.width, 44)
        XCTAssertGreaterThanOrEqual(action.frame.height, 44)
        // The fixed icon follows the full card center as Dynamic Type grows its explanation.
        XCTAssertEqual(action.frame.midY, card.frame.midY, accuracy: 1)
    }

    @MainActor
    func testLongKoreanPermissionGuidanceWrapsBeforeTheRefreshAction() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "provider-selection",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        defer { app.terminate() }

        let missingScope = UITestConditions.element(
            app,
            "provider-selection-account-missing-scope",
        )
        XCTAssertTrue(missingScope.waitForAppearance(), app.debugDescription)
        // Large text can put this synthetic setup control below the viewport.
        // Reveal only its fixture scroller; keep the production card assertions unchanged.
        guard FormUITestConditions.reveal(missingScope, in: app, scrollID: "provider-selection-fixture-controls") != nil else { return }
        let ready = NSPredicate { _, _ in missingScope.exists && missingScope.isHittable }
        XCTAssertEqual(
            UITestConditions.wait(for: [XCTNSPredicateExpectation(predicate: ready, object: nil)]),
            .completed,
            app.debugDescription,
        )
        missingScope.tap()

        let screen = UITestConditions.element(app, "provider-selection-screen")
        let card = UITestConditions.element(app, "chatgpt-account-setup")
        let permission = UITestConditions.element(app, "chatgpt-account-permission-0")
        let action = UITestConditions.element(app, "chatgpt-account-action")
        XCTAssertTrue(permission.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(action.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(action, in: app, scroll: screen)

        XCTAssertTrue(action.isHittable, app.debugDescription)
        XCTAssertEqual(action.label, "ChatGPT 다시 로그인")
        XCTAssertEqual(
            permission.label,
            "ChatGPT 직접 사용 권한이 없어 다시 로그인해 권한을 확인해야 해요.",
        )
        XCTAssertFalse(app.staticTexts["ChatGPT 다시 로그인"].exists)
        XCTAssertGreaterThan(permission.frame.height, 44, "Long Korean permission copy must wrap at large text")
        XCTAssertLessThanOrEqual(permission.frame.maxX, action.frame.minX)
        XCTAssertFalse(permission.frame.intersects(action.frame))
        XCTAssertGreaterThanOrEqual(action.frame.width, 44)
        XCTAssertGreaterThanOrEqual(action.frame.height, 44)
        XCTAssertEqual(action.frame.midY, card.frame.midY, accuracy: 1)
    }

    /// Verifies compact and Duo spacing of the connected Anthropic usage card and
    /// long Korean scope guidance at default and Accessibility XXXL text sizes.
    @MainActor
    func testAnthropicUsageCardSpacingAndLargeKoreanGuidanceAcrossLayouts() {
        verifyAnthropicUsageScreen(largeText: false, stage: "anthropic-usage-default-ko")
        verifyAnthropicUsageScreen(largeText: true, stage: "anthropic-usage-large-ko")
    }

    @MainActor
    private func verifyAnthropicUsageScreen(largeText: Bool, stage: String) {
        let app = XCUIApplication()
        var args = [
            "-OROT_TEST_SCENARIO", "settings-accounts-layout",
            "-OROT_TEST_UI_GEOMETRY", "YES",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        if largeText {
            args += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launchArguments = args
        app.launch()
        defer { app.terminate() }

        let openAccounts = UITestConditions.element(app, "settings-open-accounts")
        XCTAssertTrue(openAccounts.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(openAccounts, in: app, scrollID: "navigation-route-scroll")
        openAccounts.tap()

        let anthropicRow = UITestConditions.element(app, "settings-external-provider-anthropic-api")
        XCTAssertTrue(anthropicRow.waitForAppearance(), app.debugDescription)
        FormUITestConditions.reveal(anthropicRow, in: app, scrollID: "settings-accounts-screen")
        anthropicRow.tap()

        let screen = UITestConditions.element(app, "settings-api-account-screen")
        let card = UITestConditions.element(app, "provider-usage-card")
        let usageLink = UITestConditions.element(app, "provider-usage-official")
        let creditsLink = UITestConditions.element(app, "provider-usage-official-credits")
        let notice = UITestConditions.element(app, "anthropic-api-notice")
        XCTAssertTrue(card.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(usageLink.waitForAppearance(), app.debugDescription)
        XCTAssertTrue(creditsLink.waitForAppearance(), app.debugDescription)

        FormUITestConditions.reveal(creditsLink, in: app, scroll: screen)
        XCTAssertTrue(usageLink.isHittable, app.debugDescription)
        XCTAssertTrue(creditsLink.isHittable, app.debugDescription)
        XCTAssertGreaterThanOrEqual(usageLink.frame.height, 44)
        XCTAssertGreaterThanOrEqual(creditsLink.frame.height, 44)
        XCTAssertGreaterThanOrEqual(usageLink.frame.width, 44)
        XCTAssertGreaterThanOrEqual(creditsLink.frame.width, 44)
        // Adjacent 44pt targets sit flush without an extra card gap or excessive bottom padding.
        XCTAssertEqual(creditsLink.frame.minY - usageLink.frame.maxY, 0, accuracy: 2)
        XCTAssertLessThanOrEqual(card.frame.maxY - creditsLink.frame.maxY, 12)
        attachScreenshot(app, name: stage + "-card")

        FormUITestConditions.reveal(notice, in: app, scroll: screen)
        XCTAssertTrue(notice.exists, app.debugDescription)
        XCTAssertFalse(notice.label.contains("Organization으로 선택"), notice.label)
        if largeText {
            XCTAssertGreaterThan(notice.frame.height, 44, "Long Korean guidance must wrap at large text")
        }
        attachScreenshot(app, name: stage + "-guidance")
    }

    @MainActor
    private func attachScreenshot(_ app: XCUIApplication, name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
