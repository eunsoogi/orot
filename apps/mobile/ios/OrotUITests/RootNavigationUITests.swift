import XCTest

final class RootNavigationUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// Keep the scheduled XCTest entry in its suite file; the Settings journey shares navigation helpers.
    @MainActor
    func testSettingsKeepsAccountsBackupAndPrivacyOnTheirOwnRoutes() throws {
        try verifySettingsRoutes()
    }

    /// Keep the scheduled case in this suite while its fixture journey lives separately.
    @MainActor
    func testRootTabRemainsAboveKeyboardAndDismissesIt() throws {
        try verifyContextualConversationKeyboard()
    }

    @MainActor
    func testBackRemainsReachableWithoutHomeButton() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_PROFILE", "core", "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        defer { app.terminate() }
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        try RecordingCaptureUITestConditions.open(fromRecords: app)
        try NavigationGeometryUITestConditions.verifyRecordingBackPresentation(app, testCase: self)
        try RecordingCaptureUITestConditions.returnToRecords(fromCapture: app)
        capture(app, "records-after-back")
    }

    @MainActor
    func testRightRailKeepsAccessibleRootAndContextualNavigation() throws {
        let app = try launchRightRailWithAppearance()
        defer { app.terminate() }
        let home = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        XCTAssertTrue(home.control.isSelected)
        let rootFrame = try NavigationGeometryUITestConditions.verifyRootBoundaries(app, testCase: self)
        XCTAssertEqual(home.control.label, "한눈에 탭")
        XCTAssertEqual(home.toolbar.frame.width, 48, accuracy: 0.5)
        XCTAssertGreaterThan(home.toolbar.frame.height, home.toolbar.frame.width)
        XCTAssertGreaterThan(home.toolbar.frame.midX, app.frame.midX)
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        XCTAssertTrue(try NavigationUITestConditions.navigationAction(app, "navigation-tab-records").control.isSelected)
        try RecordingCaptureUITestConditions.open(fromRecords: app)
        let contextualFrame = try NavigationGeometryUITestConditions.captureRecordingBoundary(app, testCase: self)
        let back = try NavigationUITestConditions.navigationAction(app, "navigation-back")
        // Compare native UIKit frames captured in the same UIWindow across route navigation.
        let contextualFrames = [contextualFrame, back.control.frame]
        NavigationGeometryUITestConditions.assertSameRailCenter(rootFrame, contextualFrames: contextualFrames)
        XCTAssertEqual(back.toolbar.frame.width, 48, accuracy: 0.5)
        XCTAssertEqual(back.control.label, "이전 화면으로 돌아가기")
        XCTAssertFalse(app.buttons["navigation-home"].exists)
        try RecordingCaptureUITestConditions.returnToRecords(fromCapture: app)
        capture(app, "accessible-right-navigation")
    }

    /// The original rail journey must complete real onboarding, not bypass the persisted appearance gate.
    @MainActor
    private func launchRightRailWithAppearance() throws -> XCUIApplication {
        let app = XCUIApplication()
        // Register before preparation so assertions or throws cannot bypass the caller's later defer.
        addTeardownBlock { app.terminate() }
        app.launchArguments = ["-OROT_TEST_PROFILE", "core", "-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES"]
        app.launch()
        let conversation = UITestConditions.element(app, "rag-conversation-screen")
        let onboarding = UITestConditions.element(app, "assistant-appearance-scroll")
        FirstRunOnboardingUITestConditions.passWelcome(app, untilAnyOf: [conversation, onboarding])
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in conversation.exists || onboarding.exists }, object: nil)
        guard UITestConditions.wait(for: [ready], on: [conversation, onboarding]) == .completed else {
            throw NSError(domain: "RightRailAppearancePreparation", code: 1)
        }
        if !conversation.exists {
            // The existing product exposes this radio by its Korean label, not a stable identifier.
            // Require a visible hit target directly; do not guess an anonymous element's window for scrolling.
            let star = app.descendants(matching: .any).matching(identifier: "별").firstMatch
            let save = app.buttons["assistant-appearance-save"]
            guard star.exists, star.isHittable else { throw NSError(domain: "RightRailAppearancePreparation", code: 2) }
            star.tap()
            guard FormUITestConditions.reveal(save, in: app, scrollID: "assistant-appearance-scroll") != nil,
                  save.isEnabled, save.isHittable else { throw NSError(domain: "RightRailAppearancePreparation", code: 3) }
            save.tap()
            FirstRunOnboardingUITestConditions.skipRecordSync(app, before: conversation)
        }
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        XCTAssertFalse(onboarding.exists)
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"])
        return app
    }

    @MainActor
    func testLargeTextKeepsRootTabsAndRecordingActionsReachable() throws {
        // Reuse the opt-in synthetic appearance prerequisite, never a production bypass.
        let fixture = ["-OROT_E2E_PROBE", "medical-document-import", "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic", "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES"]
        let normal = launch(fixture)
        let normalTitleHeight = UITestConditions.element(normal, "overview-recent-changes").frame.height
        XCTAssertGreaterThan(normalTitleHeight, 0, "Measure the rendered Recent Changes heading, not the hidden route title")
        normal.terminate()
        let indicatorMode = ProcessInfo.processInfo.environment["OROT_TEST_DUO_TOP_INDICATOR_GEOMETRY"]
        let identity = indicatorMode == "SIDE_TO_TOP" ? ["-OROT_TEST_NAVIGATION_FOCUS_OBSERVATION", "YES"] : []
        let app = launch(fixture + identity + ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        defer { app.terminate() }
        // Observe the actual rendered enlargement, rather than treating the launch argument as proof of large text.
        XCTAssertGreaterThan(UITestConditions.element(app, "overview-recent-changes").frame.height, normalTitleHeight)
        try NavigationUITestConditions.scrollToBottom(app, "navigation-route-scroll")
        if indicatorMode == "SIDE_TO_TOP" {
            try NavigationBottomGapUITestConditions.verifySideToTopTransition(app, testCase: self)
            try NavigationUITestConditions.scrollToBottom(app, "navigation-route-scroll")
        }
        try NavigationBottomGapUITestConditions.assertDockedHomeBottom(app, testCase: self)
        if indicatorMode == "YES" {
            try NavigationBottomGapUITestConditions.verifyTopIndicatorBottomNavigation(app, testCase: self)
        }
        // Home's root stays measurable across scroll positions, independently of the shared composer.
        try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-screen"])
        _ = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        capture(app, "home-xxxl-glass-tabs")
        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        try RecordingCaptureUITestConditions.open(fromRecords: app)
        let microphone = UITestConditions.element(app, "recording-microphone-control")
        RecordingFixtureUITestConditions.prepareRecordingAction(app, microphone: microphone)
        XCTAssertTrue(microphone.exists && microphone.isHittable)
        capture(app, "recording-xxxl-navigation")
        try RecordingCaptureUITestConditions.returnToRecords(fromCapture: app)
    }

    @MainActor
    func launch(_ arguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_PROFILE", "core", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"] + arguments
        app.launch()
        XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "rag-conversation-screen"), in: app))
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        XCTAssertNoThrow(try NavigationUITestConditions.openTab(app, "overview", markers: ["overview-title"]))
        return app
    }

    @MainActor
    func tap(_ app: XCUIApplication, _ identifier: String) {
        // These actions are buttons. A typed, unique query avoids the remote first-match walk through unrelated
        // containers and text nodes; it still resolves the live control again after every route change.
        let element = app.buttons[identifier]
        XCTAssertTrue(element.waitForAppearance())
        UITestConditions.scrollTo(element, in: app)
        element.tap()
    }

    @MainActor
    func backToSettings(_ app: XCUIApplication) throws {
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["settings-title"])
    }

    @MainActor
    func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
