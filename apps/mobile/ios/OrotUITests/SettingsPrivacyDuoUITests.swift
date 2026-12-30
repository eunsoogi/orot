import XCTest

final class SettingsPrivacyDuoUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// The real privacy page over a consent that is stored in the app's own database: one page, its
    /// overseas notice, the withdrawal, and the measured Duo content lane.
    @MainActor
    func testConsentConfirmationAndClearedStateSurviveDuoReflow() throws {
        let app = XCUIApplication()
        let originalOrientation = XCUIDevice.shared.orientation
        defer {
            XCUIDevice.shared.orientation = originalOrientation
            UITestConditions.terminateStandaloneApp(app)
        }
        XCUIDevice.shared.orientation = .portrait
        app.launchArguments = ["-OROT_TEST_SCENARIO", "external-consent", "-OROT_EXTERNAL_CONSENT", "stored-overseas"]
        app.launch()
        XCTAssertTrue(UITestConditions.element(app, "external-consent-stored").waitForAppearance(), app.debugDescription)
        app.terminate()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_TEST_UI_GEOMETRY", "YES",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()

        try RoutesAppearanceUITestConditions.prepare(app) // A fresh install still shows first-run onboarding.
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        let privacyEntry = UITestConditions.element(app, "settings-open-permissions-and-sync")
        UITestConditions.scrollTo(privacyEntry, in: app)
        privacyEntry.tap()
        NavigationUITestConditions.route(app, markers: ["settings-permissions-and-sync-title"])

        for title in ["마이크", "음성 인식", "건강", "캘린더"] {
            XCTAssertTrue(app.staticTexts[title].exists)
        }
        XCTAssertEqual(UITestConditions.element(app, "settings-privacy-permissions").descendants(matching: .switch).count, 0, "Permission rows describe iOS-owned controls")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["settings-title"])
        let policy = UITestConditions.element(app, "settings-open-privacy-policy")
        UITestConditions.scrollTo(policy, in: app)
        policy.tap()
        NavigationUITestConditions.route(app, markers: ["settings-privacy-policy-title"])
        capture(app, "folded")
        try verifyPrivacyPanels(app)

        let row = UITestConditions.element(app, "unified-consent-overseas-transfer-checkbox")
        XCTAssertEqual(row.label, "필수, 개인정보 국외 이전 동의")
        XCTAssertTrue(row.isHittable && row.isEnabled)
        app.buttons["개인정보 국외 이전 동의 전체 보기"].tap()
        let heading = UITestConditions.element(app, "settings-privacy-external-transfer-title")
        let scroll = UITestConditions.element(app, "settings-privacy-scroll")
        let shown = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in heading.isHittable && heading.frame.minY < scroll.frame.midY },
            object: nil,
        )
        XCTAssertEqual(UITestConditions.wait(for: [shown], on: [heading]), .completed, app.debugDescription)
        capture(app, "overseas-notice")

        let initialWidth = app.windows.firstMatch.frame.width
        let confirmation = untick(app, row)
        XCUIDevice.shared.orientation = .landscapeLeft
        waitForWindowWidthChange(app, from: initialWidth)
        XCTAssertTrue(confirmation.exists, "The explicit choice must remain open during reflow")
        confirmation.buttons["취소"].tap()
        XCTAssertTrue(row.exists && row.isEnabled)
        XCTAssertFalse(UITestConditions.element(app, "inference-consent-cleared").exists)

        untick(app, row).buttons["동의 철회"].tap()
        let cleared = UITestConditions.element(app, "inference-consent-cleared")
        let withdrawn = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in cleared.exists && !row.isEnabled },
            object: nil,
        )
        XCTAssertEqual(UITestConditions.wait(for: [withdrawn], on: [cleared, row]), .completed, app.debugDescription)

        let landscapeWidth = app.windows.firstMatch.frame.width
        XCUIDevice.shared.orientation = .portrait
        waitForWindowWidthChange(app, from: landscapeWidth)
        XCTAssertTrue(cleared.exists, "The completed withdrawal must survive reflow")
        capture(app, "withdrawn")
    }

    /// Presses the ticked row and reads the question that comes before the withdrawal.
    @MainActor
    private func untick(_ app: XCUIApplication, _ row: XCUIElement) -> XCUIElement {
        let scroll = UITestConditions.element(app, "settings-privacy-scroll")
        for _ in 0 ..< 12 where !row.isHittable {
            scroll.swipeDown(velocity: .fast)
        }
        XCTAssertTrue(row.isHittable, "The row must remain reachable after reflow")
        row.tap()
        let confirmation = app.alerts["외부 전송 동의를 철회할까요?"]
        XCTAssertTrue(UITestConditions.exists(confirmation), app.debugDescription)
        XCTAssertTrue(confirmation.staticTexts[
            "국외 이전 동의와 저장된 외부 전송 동의를 모두 철회하고, 진행 중인 자동 승인을 무효화해요. 진료 기록이나 다른 앱 자료는 삭제되지 않아요. 다음 외부 전송 전에 모델 설정에서 다시 동의해 주세요.",
        ].exists)
        return confirmation
    }

    @MainActor
    private func capture(_ app: XCUIApplication, _ name: String) {
        NavigationGeometryUITestConditions.captureScreen(app, name: "privacy-policy-\(name)", testCase: self)
    }

    /// Checks horizontal viewport containment while allowing vertical scroll overflow.
    @MainActor
    private func verifyPrivacyPanels(_ app: XCUIApplication) throws {
        let scroll = UITestConditions.element(app, "settings-privacy-scroll")
        let columns = UITestConditions.element(app, "settings-privacy-columns")
        let primary = UITestConditions.element(app, "settings-privacy-policy-summary")
        let secondary = UITestConditions.element(app, "settings-privacy-external-transfer")
        XCTAssertTrue(UITestConditions.exists(scroll))
        XCTAssertTrue(UITestConditions.exists(columns))
        XCTAssertTrue(UITestConditions.exists(primary))
        XCTAssertTrue(UITestConditions.exists(secondary))

        let contentFrame = columns.frame
        let primaryFrame = primary.frame
        let secondaryFrame = secondary.frame
        XCTAssertGreaterThanOrEqual(contentFrame.minX, scroll.frame.minX - 1)
        XCTAssertLessThanOrEqual(contentFrame.maxX, scroll.frame.maxX + 1)
        XCTAssertTrue(contentFrame.contains(primaryFrame))
        XCTAssertTrue(contentFrame.contains(secondaryFrame))
        let stacked = abs(primaryFrame.minX - secondaryFrame.minX) <= 1 &&
            primaryFrame.maxY <= secondaryFrame.minY + 1
        XCTAssertTrue(stacked, "Policy and consent sections must share one vertical page")

        // A page below Settings shows Back in the rail instead of the root tabs.
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        XCTAssertGreaterThan(navigation.toolbar.frame.height, navigation.toolbar.frame.width)
        XCTAssertLessThanOrEqual(
            max(primaryFrame.maxX, secondaryFrame.maxX),
            navigation.toolbar.frame.minX + 1,
            "Privacy content must stay clear of the measured right navigation lane",
        )
    }

    @MainActor
    private func waitForWindowWidthChange(_ app: XCUIApplication, from width: CGFloat) {
        let changed = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in abs(app.windows.firstMatch.frame.width - width) > 1 },
            object: nil,
        )
        XCTAssertEqual(UITestConditions.wait(for: [changed], on: [app.windows.firstMatch]), .completed, app.debugDescription)
    }
}
