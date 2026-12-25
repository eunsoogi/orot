import XCTest

/// Exercises the production citation overlay and return route with an opt-in SQLCipher fixture.
final class EvidenceSourceDuoUITests: OrotFailFastTestCase {
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    /// Measures actual disease/source routes independently of keyboard and orientation completion.
    @MainActor
    func testSyntheticSourceSelectionAndReturnKeepContentBoundaries() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "ai-feature-visit-questions",
            "-OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE", "synthetic",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-OROT_TEST_DUO_RAIL_MOUNT_OBSERVATION", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryLarge",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        // Cold fixture setup can still own the startup surface when XCTest launches.
        let overview = node(app, "overview-title")
        let seedError = node(app, "ai-feature-appearance-seed-error")
        let launchReady = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            overview.exists || seedError.exists
        }, object: nil)
        guard XCTWaiter.wait(for: [launchReady], timeout: 45) == .completed else {
            XCTFail("Synthetic setup did not reach Overview or report an appearance seed error")
            throw RouteError.conditionUnsatisfied
        }
        try requireOverview(app)
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["overview-overview-sections"], name: "overview-entry-content-boundary", testCase: self, navigationID: "navigation-tab-overview")
        try submitSourceQuestion(app)
        try openTranscript(app)
        let citation = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "원문 근거 열기")).firstMatch
        try require("Committed source citation is reachable") { citation.exists && citation.isHittable }
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["conversation-read-only-transcript"], name: "conversation-result-content-boundary", testCase: self)
        citation.tap()
        try requireSourceDetail(app)
        XCTAssertTrue(app.staticTexts["합성 원문 기록: 측정 결과를 저장할 때 남긴 설명입니다."].exists)
        try captureSourceContentBoundary(app, name: "evidence-source-content-boundary")
        let source = node(app, "ai-feature-source-section-1")
        XCTAssertTrue(source.exists && source.isHittable)
        source.tap()
        XCTAssertTrue(source.isSelected)
        XCTAssertTrue(app.staticTexts["합성 저장 기록"].exists)
        try captureSourceContentBoundary(app, name: "evidence-source-selection-boundary")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try requireTranscript(app)
        XCTAssertTrue(citation.exists && citation.isHittable)
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["conversation-read-only-transcript"], name: "conversation-source-return-boundary", testCase: self)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try requireOverview(app)
        try verifyKeyboardAfterRootTabReturn(app)
    }

    @MainActor
    func testEvidenceSourceDetailsReflowWithoutLosingReturnState() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "ai-feature-visit-questions",
            "-OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE", "synthetic",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer {
            XCUIDevice.shared.orientation = .portrait
            UITestConditions.terminateStandaloneApp(app)
        }

        try requireOverview(app)
        try submitSourceQuestion(app)
        try openTranscript(app)
        let citation = app.buttons.matching(
            NSPredicate(format: "label CONTAINS %@", "원문 근거 열기"),
        ).firstMatch
        XCTAssertTrue(UITestConditions.exists(citation), app.debugDescription)
        citation.tap()

        XCTAssertTrue(UITestConditions.exists(node(app, "ai-feature-source-detail")))
        XCTAssertTrue(app.staticTexts["합성 원문 기록: 측정 결과를 저장할 때 남긴 설명입니다."].exists)
        let sourceTab = node(app, "ai-feature-source-section-1")
        XCTAssertTrue(UITestConditions.exists(sourceTab), app.debugDescription)
        sourceTab.tap()
        XCTAssertTrue(app.staticTexts["합성 저장 기록"].exists)

        let previousFrame = app.frame
        XCUIDevice.shared.orientation = .landscapeLeft
        let orientationChanged = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in
                let frame = app.frame
                return !frame.isEmpty && frame.width > frame.height &&
                    (abs(frame.width - previousFrame.width) > 0.5 ||
                        abs(frame.height - previousFrame.height) > 0.5)
            },
            object: nil,
        )
        XCTAssertEqual(UITestConditions.wait(for: [orientationChanged], on: [app]), .completed)

        let primary = node(app, "ai-feature-source-selection")
        let secondary = node(app, "ai-feature-source-content")
        XCTAssertTrue(UITestConditions.exists(primary), app.debugDescription)
        XCTAssertTrue(UITestConditions.exists(secondary), app.debugDescription)
        XCTAssertGreaterThanOrEqual(secondary.frame.minY, primary.frame.maxY)
        XCTAssertTrue(app.staticTexts["합성 저장 기록"].exists)

        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try requireTranscript(app)
        XCTAssertTrue(UITestConditions.exists(citation), app.debugDescription)
    }

    /// Treat a real History navigation as committed dismissal, never as animation reversal.
    @MainActor
    func testCanonicalOverviewComposerReopensAfterHistoryDismissal() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "ai-feature-visit-questions",
            "-OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE", "synthetic",
            "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        let overview = node(app, "overview-title")
        let onboarding = node(app, "assistant-appearance-scroll")
        FirstRunOnboardingUITestConditions.passWelcome(app, untilAnyOf: [overview, onboarding])
        try waitForSettledRoute("Overview or real appearance onboarding must open", on: [overview, onboarding]) {
            overview.exists || onboarding.exists
        }
        if !overview.exists {
            let star = app.descendants(matching: .any).matching(identifier: "별").firstMatch
            let save = app.buttons["assistant-appearance-save"]
            try waitForSettledRoute("The real appearance control is actionable", on: [star]) { star.exists && star.isHittable }
            star.tap()
            guard FormUITestConditions.reveal(save, in: app, scrollID: "assistant-appearance-scroll") != nil else {
                throw SettledRouteError.unsatisfied
            }
            XCTAssertTrue(save.isEnabled && save.isHittable)
            save.tap()
            FirstRunOnboardingUITestConditions.skipRecordSync(app, before: overview)
        }
        let input = app.textViews["rag-conversation-input"].firstMatch
        let keyboard = app.keyboards.firstMatch
        let send = node(app, "rag-conversation-send")
        let history = node(app, "conversation-composer-history")
        try waitForSettledRoute("Canonical Overview composer is ready", on: [overview, input]) { overview.exists && input.exists && input.isHittable }
        let selected = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        XCTAssertTrue(selected.control.isSelected)
        XCTAssertGreaterThan(selected.toolbar.frame.midX, app.frame.midX)
        XCTAssertGreaterThan(selected.toolbar.frame.height, selected.toolbar.frame.width)
        XCTAssertFalse(keyboard.exists)

        input.tap()
        input.typeText("source")
        try diagnoseFirstSourceReadiness(input: input, send: send, keyboard: keyboard, app: app)
        send.tap()
        try waitForSettledRoute("The synthetic source request has completed", on: [node(app, "rag-conversation-cancel"), input]) {
            !self.node(app, "rag-conversation-cancel").exists && (input.value as? String)?.lowercased() != "source"
        }
        if !keyboard.exists {
            input.tap()
        }
        input.typeText("draft")
        try waitForSettledRoute("Draft and History are reachable before dismissal", on: [input, send, history, keyboard]) {
            (input.value as? String)?.lowercased() == "draft" &&
                self.controlsAboveSettledKeyboard([input, send, history], keyboard: keyboard, app: app)
        }
        history.tap()

        let citation = try settledHistoryCitation(app, keyboard: keyboard, name: "source-journey-read-only-history")
        citation.tap()
        try settledSourceDetail(app)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        _ = try settledHistoryCitation(app, keyboard: keyboard, name: "source-journey-history-returned-from-source")
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try waitForSettledRoute("Canonical Overview restores the same draft before reopening", on: [overview, input, keyboard]) {
            overview.exists && input.exists && input.isHittable && !keyboard.exists &&
                (input.value as? String)?.lowercased() == "draft"
        }
        input.tap()
        let q = keyboard.keys.matching(NSPredicate(format: "label ==[c] %@", "q")).firstMatch
        try waitForSettledRoute("The reopened system key and the actual Send are reachable", on: [input, send, keyboard, q]) {
            self.controlsAboveSettledKeyboard([input, send], keyboard: keyboard, app: app) &&
                q.exists && q.isHittable && keyboard.frame.contains(q.frame)
        }
        q.tap()
        try waitForSettledRoute("The real keyboard edits the restored draft in the same composer", on: [input, send, keyboard]) {
            (input.value as? String)?.lowercased() == "draftq" &&
                send.isEnabled && self.controlsAboveSettledKeyboard([input, send], keyboard: keyboard, app: app)
        }
    }
}
