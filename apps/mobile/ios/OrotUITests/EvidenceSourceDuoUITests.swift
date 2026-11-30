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
            "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryLarge",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let conversation = node(app, "rag-conversation-screen")
        let seedError = node(app, "ai-feature-appearance-seed-error")
        try ConversationHitUITestObservation.require("Conversation launch or synthetic appearance seed failed") {
            conversation.exists || seedError.exists
        }
        guard !seedError.exists else {
            XCTFail("Synthetic appearance seed failed")
            return
        }
        try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["rag-conversation-screen"], name: "conversation-entry-content-boundary", testCase: self, navigationID: "navigation-tab-conversation")
        // The opt-in fixture reads reserved synthetic rows and returns a fixed answer without model dispatch.
        submitSourceQuestion(app)
        let citation = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "원문 근거 열기")).firstMatch
        XCTAssertTrue(UITestConditions.exists(citation) && citation.isHittable)
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["rag-conversation-screen"], name: "conversation-result-content-boundary", testCase: self, navigationID: "navigation-tab-conversation")
        citation.tap()
        NavigationUITestConditions.route(app, markers: ["ai-feature-source-detail"])
        XCTAssertTrue(app.staticTexts["합성 원문 기록: 측정 결과를 저장할 때 남긴 설명입니다."].exists)
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["ai-feature-source-detail", "ai-feature-source-detail-columns-primary"], name: "evidence-source-content-boundary", testCase: self)
        let source = node(app, "ai-feature-source-section-1")
        XCTAssertTrue(source.exists && source.isHittable)
        source.tap()
        XCTAssertTrue(source.isSelected)
        XCTAssertTrue(app.staticTexts["합성 저장 기록"].exists)
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["ai-feature-source-detail"], name: "evidence-source-selection-boundary", testCase: self)
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        XCTAssertTrue(citation.exists && citation.isHittable)
        try NavigationGeometryUITestConditions.captureChildBoundary(app, viewportIDs: ["rag-conversation-screen"], name: "conversation-source-return-boundary", testCase: self, navigationID: "navigation-tab-conversation")
        try verifyKeyboardAfterRootTabReturn(app)
    }

    @MainActor
    func testEvidenceSourceDetailsReflowWithoutLosingReturnState() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "ai-feature-visit-questions",
            "-OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE", "synthetic",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer {
            XCUIDevice.shared.orientation = .portrait
            UITestConditions.terminateStandaloneApp(app)
        }

        XCTAssertTrue(UITestConditions.exists(node(app, "rag-conversation-screen")))
        try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])
        submitSourceQuestion(app)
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
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        XCTAssertTrue(UITestConditions.exists(citation), app.debugDescription)
    }

    /// Use real root tabs and the existing committed synthetic answer with the user's unsent draft.
    @MainActor
    private func verifyKeyboardAfterRootTabReturn(_ app: XCUIApplication) throws {
        let input = node(app, "rag-conversation-input")
        let answer = node(app, "rag-conversation-answer-body")
        let keyboard = app.keyboards.firstMatch
        let send = app.buttons["rag-conversation-send"].firstMatch
        try ConversationHitUITestObservation.require("Composer is reachable after source return") { input.exists && input.isHittable }
        input.tap()
        input.typeText("draft")
        try ConversationHitUITestObservation.require("Root draft is ready") {
            (input.value as? String)?.lowercased() == "draft" && send.exists
        }
        try ConversationHitUITestObservation.assertVisible(answer, in: app, phase: "before-tab-switch", testCase: self)

        try NavigationUITestConditions.openTab(app, "records", markers: ["records-title"])
        try ConversationHitUITestObservation.require("Leaving Conversation dismisses its keyboard") { !keyboard.exists }
        try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])
        try ConversationHitUITestObservation.require("Original draft returns with the Conversation tab") {
            input.exists && input.isHittable && (input.value as? String)?.lowercased() == "draft"
        }
        input.tap()
        try ConversationHitUITestObservation.assertVisible(answer, in: app, phase: "after-tab-return", testCase: self)
        try RoutesVisibleContentUITestConditions.conversationControl(input, in: app)
        try RoutesVisibleContentUITestConditions.conversationControl(send, in: app)
        XCTAssertEqual((input.value as? String)?.lowercased(), "draft")
    }

    @MainActor
    private func submitSourceQuestion(_ app: XCUIApplication) {
        let input = node(app, "rag-conversation-input")
        XCTAssertTrue(UITestConditions.exists(input) && input.isHittable)
        input.tap()
        input.typeText("source")
        let send = node(app, "rag-conversation-send")
        XCTAssertTrue(send.exists && send.isHittable)
        send.tap()
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }
}
