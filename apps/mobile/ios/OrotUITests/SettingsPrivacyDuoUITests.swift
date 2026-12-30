import XCTest

final class SettingsPrivacyDuoUITests: OrotFailFastTestCase {
    private typealias Page = SettingsConsentUITestConditions

    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// The real privacy page over consents that are stored in the app's own database: one page, the
    /// notice of each row, both withdrawals, and the measured Duo content lane.
    @MainActor
    func testConsentConfirmationAndClearedStateSurviveDuoReflow() throws {
        let app = XCUIApplication()
        let originalOrientation = XCUIDevice.shared.orientation
        defer {
            XCUIDevice.shared.orientation = originalOrientation
            UITestConditions.terminateStandaloneApp(app)
        }
        XCUIDevice.shared.orientation = .portrait
        Page.launchWithStoredConsents(app)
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
        Page.openPolicy(app)
        Page.capture(app, "folded", testCase: self)
        try verifyPrivacyPanels(app)

        let row = UITestConditions.element(app, Page.overseas)
        let transfer = UITestConditions.element(app, Page.transfer)
        Page.readBothNotices(app, testCase: self)

        // The first withdrawal and its relaunch need no other window size, so they come before the reflow.
        Page.withdraw(app, Page.transfer, thenTransfer: false, overseas: true)
        Page.relaunch(app)
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        Page.openPolicy(app)
        Page.assertRows(app, transfer: false, overseas: true)
        Page.capture(app, "external-ai-withdrawn", testCase: self)

        let initialWidth = app.windows.firstMatch.frame.width
        let confirmation = Page.untick(app, Page.overseas)
        XCUIDevice.shared.orientation = .landscapeLeft
        waitForWindowWidthChange(app, from: initialWidth)
        XCTAssertTrue(confirmation.exists, "The explicit choice must remain open during reflow")
        confirmation.buttons["취소"].tap()
        XCTAssertTrue(row.exists && row.isEnabled && !transfer.isEnabled)
        XCTAssertFalse(UITestConditions.element(app, "inference-consent-cleared").exists)

        Page.withdraw(app, Page.overseas, thenTransfer: false, overseas: false)
        let cleared = UITestConditions.element(app, "inference-consent-cleared")
        let landscapeWidth = app.windows.firstMatch.frame.width
        XCUIDevice.shared.orientation = .portrait
        waitForWindowWidthChange(app, from: landscapeWidth)
        XCTAssertTrue(cleared.exists, "The completed withdrawal must survive reflow")
        Page.capture(app, "withdrawn", testCase: self)

        Page.relaunch(app)
        try NavigationUITestConditions.openTab(app, "settings", markers: ["settings-title"])
        Page.openPolicy(app)
        Page.assertRows(app, transfer: false, overseas: false)
    }

    /// Checks horizontal viewport containment while allowing vertical scroll overflow.
    @MainActor
    private func verifyPrivacyPanels(_ app: XCUIApplication) throws {
        let scroll = UITestConditions.element(app, "settings-privacy-scroll")
        let columns = UITestConditions.element(app, "settings-privacy-columns")
        XCTAssertFalse(UITestConditions.element(app, "settings-privacy-policy-summary").exists)
        let primary = UITestConditions.element(app, "settings-privacy-policy-document")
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

/// The two consent rows of the settings, over consents that are stored in the app's own database.
@MainActor
enum SettingsConsentUITestConditions {
    static let transfer = "unified-consent-transfer-checkbox"
    static let overseas = "unified-consent-overseas-transfer-checkbox"
    private static let scroll = "settings-privacy-scroll"

    /// Stores both synthetic consents, then opens the ordinary app over them.
    static func launchWithStoredConsents(_ app: XCUIApplication) {
        app.launchArguments = ["-OROT_TEST_SCENARIO", "external-consent", "-OROT_EXTERNAL_CONSENT", "stored-consents"]
        app.launch()
        XCTAssertTrue(UITestConditions.element(app, "external-consent-stored").waitForAppearance(), app.debugDescription)
        relaunch(app)
    }

    static func relaunch(_ app: XCUIApplication) {
        app.terminate()
        app.launchArguments = [
            "-OROT_TEST_PROFILE", "core",
            "-OROT_TEST_UI_GEOMETRY", "YES",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
    }

    static func openPolicy(_ app: XCUIApplication) {
        let policy = UITestConditions.element(app, "settings-open-privacy-policy")
        UITestConditions.scrollTo(policy, in: app)
        policy.tap()
        NavigationUITestConditions.route(app, markers: ["settings-privacy-policy-title"])
    }

    /// Waits until each row shows what is stored. A row without a consent cannot be pressed.
    static func assertRows(_ app: XCUIApplication, transfer given: Bool, overseas chosen: Bool) {
        let rows = [UITestConditions.element(app, transfer), UITestConditions.element(app, overseas)]
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated {
                rows.allSatisfy(\.exists) && rows[0].isEnabled == given && rows[1].isEnabled == chosen
            }
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [shown], on: rows), .completed, app.debugDescription)
    }

    /// Both rows are ticked, and each full view brings its own notice up without changing them.
    static func readBothNotices(_ app: XCUIApplication, testCase: XCTestCase) {
        assertRows(app, transfer: true, overseas: true)
        let rows = [UITestConditions.element(app, transfer), UITestConditions.element(app, overseas)]
        XCTAssertEqual(rows.map(\.label), ["필수, 외부 AI 전송 동의", "필수, 개인정보 국외 이전 동의"])
        XCTAssertLessThanOrEqual(rows[0].frame.maxY, rows[1].frame.minY + 1)
        openNotice(app, of: "외부 AI 전송 동의", heading: "privacy-section-ai-and-external-services-title")
        capture(app, "external-ai-notice", testCase: testCase)
        reveal(app, rows[0])
        openNotice(app, of: "개인정보 국외 이전 동의", heading: "settings-privacy-external-transfer-title")
        capture(app, "overseas-notice", testCase: testCase)
        reveal(app, rows[0])
        assertRows(app, transfer: true, overseas: true)
    }

    /// Withdraws one consent. The other row keeps its state.
    static func withdraw(_ app: XCUIApplication, _ row: String, thenTransfer given: Bool, overseas chosen: Bool) {
        untick(app, row).buttons["동의 철회"].tap()
        assertRows(app, transfer: given, overseas: chosen)
        XCTAssertTrue(UITestConditions.element(app, "inference-consent-cleared").waitForAppearance(), app.debugDescription)
    }

    /// Presses the ticked row and reads the question that comes before the withdrawal.
    static func untick(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        let names = ["외부 AI 전송 동의", "개인정보 국외 이전 동의"]
        let (item, other) = id == transfer ? (names[0], names[1]) : (names[1], names[0])
        let row = UITestConditions.element(app, id)
        reveal(app, row)
        row.tap()
        let confirmation = app.alerts["\(item)를 철회할까요?"]
        XCTAssertTrue(UITestConditions.exists(confirmation), app.debugDescription)
        let body = "\(item)를 철회하고, 진행 중인 자동 승인을 무효화해요. \(other)는 바뀌지 않아요. " +
            "진료 기록이나 다른 앱 자료는 삭제되지 않아요. 다음 외부 전송 전에 모델 설정에서 다시 동의해 주세요."
        XCTAssertTrue(confirmation.staticTexts[body].exists)
        return confirmation
    }

    static func capture(_ app: XCUIApplication, _ name: String, testCase: XCTestCase) {
        NavigationGeometryUITestConditions.captureScreen(app, name: "privacy-policy-\(name)", testCase: testCase)
    }

    /// Scrolls back up to a consent row.
    private static func reveal(_ app: XCUIApplication, _ row: XCUIElement) {
        let page = UITestConditions.element(app, scroll)
        for _ in 0 ..< 12 where !row.isHittable {
            page.swipeDown(velocity: .fast)
        }
        XCTAssertTrue(row.isHittable, "The row must remain reachable")
    }

    /// Opens the full view of one row, which brings its own heading into the upper half of the page.
    private static func openNotice(_ app: XCUIApplication, of item: String, heading id: String) {
        app.buttons["\(item) 전체 보기"].tap()
        let heading = UITestConditions.element(app, id)
        let page = UITestConditions.element(app, scroll)
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            MainActor.assumeIsolated { heading.isHittable && heading.frame.minY < page.frame.midY }
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [shown], on: [heading]), .completed, app.debugDescription)
    }
}
