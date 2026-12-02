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
        XCTAssertEqual(UITestConditions.wait(for: [orientationChanged]), .completed)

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

    /// Use real root tabs and the existing committed synthetic answer with the user's unsent draft.
    @MainActor
    private func verifyKeyboardAfterRootTabReturn(_ app: XCUIApplication) throws {
        let input = node(app, "rag-conversation-input")
        let keyboard = app.keyboards.firstMatch
        let send = app.buttons["rag-conversation-send"].firstMatch
        input.tap()
        input.typeText("draft")
        try requireOverviewDraft(input, send: send, keyboard: keyboard)

        try visitRootTab("records", marker: node(app, "records-title"), in: app)
        try require("Leaving Overview dismisses its keyboard") { !keyboard.exists }
        try visitRootTab("overview", marker: node(app, "overview-title"), in: app)
        try requireOverview(app)
        try require("Original draft returns to the Overview composer") {
            input.exists && input.isHittable && (input.value as? String)?.lowercased() == "draft"
        }
        input.tap()
        try requireOverviewDraft(input, send: send, keyboard: keyboard)
        try openTranscript(app)
        let answer = node(app, "rag-conversation-answer-body")
        let citation = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "원문 근거 열기")).firstMatch
        try require("The saved answer and citation remain reachable after tab return") {
            answer.exists && answer.isHittable && citation.exists && citation.isHittable
        }
        // Pair the first post-keyboard rail owner with the terminal AX and native samples.
        try require("History dismisses the Overview keyboard") { !keyboard.exists }
        _ = NavigationUITestConditions.observationSnapshot(app, testCase: self, attachmentName: "history-back-after-keyboard")
        guard app.buttons["navigation-back"].waitForExistence(timeout: 8) else {
            // Preserve the rendered rail alongside the accessibility failure evidence.
            _ = NavigationUITestConditions.observationSnapshot(app, testCase: self, attachmentName: "history-back-native-geometry")
            let screenshot = XCTAttachment(screenshot: app.screenshot())
            screenshot.name = "history-back-rendered"
            screenshot.lifetime = .keepAlways
            add(screenshot)
            let hierarchy = XCTAttachment(string: app.debugDescription)
            hierarchy.name = "history-back-accessibility"
            hierarchy.lifetime = .keepAlways
            add(hierarchy)
            throw RouteError.historyBackUnavailable
        }
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try requireOverview(app)
        let transcript = node(app, "conversation-read-only-transcript")
        try require("Back closes the read-only History route") { !transcript.exists }
        XCTAssertEqual((input.value as? String)?.lowercased(), "draft")
    }

    /// Overview owns the stock composer while its History action owns completed replies and citations.
    @MainActor
    private func openTranscript(_ app: XCUIApplication) throws {
        let history = node(app, "conversation-composer-history")
        try require("Overview History is reachable") { history.exists && history.isHittable }
        history.tap()
        try requireTranscript(app)
    }

    @MainActor
    private func requireSourceDetail(_ app: XCUIApplication) throws {
        let detail = node(app, "ai-feature-source-detail")
        try require("Citation opens source detail") { detail.exists }
    }

    /// The vertical indicator and horizontal menu can borrow rail space while their content owners stay inside the lane.
    @MainActor
    private func captureSourceContentBoundary(_ app: XCUIApplication, name: String) throws {
        try NavigationGeometryUITestConditions.captureChildBoundary(
            app,
            viewportIDs: ["ai-feature-source-heading", "ai-feature-source-detail-columns-primary", "ai-feature-source-selection-owner", "ai-feature-source-content"],
            name: name,
            testCase: self,
        )
    }

    @MainActor
    private func requireTranscript(_ app: XCUIApplication) throws {
        let transcript = node(app, "conversation-read-only-transcript")
        try require("History opens the read-only transcript") { transcript.exists }
    }

    @MainActor
    private func requireOverview(_ app: XCUIApplication) throws {
        let overview = app.buttons["navigation-tab-overview"] // Native selection identifies the active route.
        let input = FormUITestConditions.multilineInput(app, identifier: "rag-conversation-input")
        let seedError = node(app, "ai-feature-appearance-seed-error")
        try require("Selected Overview composer input did not become hittable after synthetic appearance setup") {
            seedError.exists || (input.exists && input.isHittable && overview.exists && overview.isSelected)
        }
        if seedError.exists {
            throw RouteError.appearanceSeedFailed
        }
    }

    @MainActor
    private func visitRootTab(_ tab: String, marker: XCUIElement, in app: XCUIApplication) throws {
        let identifier = "navigation-tab-\(tab)"
        let control = app.buttons[identifier]
        try require("Root tab is available: \(tab). \(NavigationUITestConditions.captureUnavailableRootTab(app, identifier, testCase: self))") { control.exists }
        try NavigationUITestConditions.tapNavigation(app, identifier)
        try require("Root tab opened its own route: \(tab)") { marker.exists }
    }

    @MainActor
    private func requireOverviewDraft(_ input: XCUIElement, send: XCUIElement, keyboard: XCUIElement) throws {
        try require("Draft, input and Send are reachable with the keyboard") {
            (input.value as? String)?.lowercased() == "draft" &&
                input.isHittable && send.isHittable && send.isEnabled && keyboard.exists && keyboard.isHittable
        }
        let top = keyboard.frame.minY
        XCTAssertLessThanOrEqual(input.frame.maxY, top + 1)
        XCTAssertLessThanOrEqual(send.frame.maxY, top + 1)
    }

    @MainActor
    private func submitSourceQuestion(_ app: XCUIApplication) throws {
        let input = node(app, "rag-conversation-input")
        input.tap()
        input.typeText("source")
        let send = node(app, "rag-conversation-send")
        try require("Synthetic source question is ready to send") { send.exists && send.isHittable && send.isEnabled }
        send.tap()
        let stop = node(app, "rag-conversation-cancel")
        // The glass action swaps between Send and Stop. The caller checks the separate History control.
        try require("Synthetic request leaves the composer before opening History") {
            (input.value as? String)?.lowercased() != "source" && !stop.exists
        }
    }

    /// Keep stock route checks bounded independently of the rapid keyboard transition observer.
    @MainActor
    private func require(_ description: @autoclosure () -> String, _ condition: @escaping () -> Bool) throws {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in condition() }, object: nil)
        guard XCTWaiter.wait(for: [ready], timeout: 12) == .completed else {
            XCTFail(description())
            throw RouteError.conditionUnsatisfied
        }
    }

    private enum RouteError: Error { case appearanceSeedFailed, historyBackUnavailable, conditionUnsatisfied }

    @MainActor
    private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }
}
