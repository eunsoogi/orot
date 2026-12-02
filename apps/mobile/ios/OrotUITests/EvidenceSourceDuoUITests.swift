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
            "-OROT_TEST_UI_GEOMETRY", "YES", "-OROT_TEST_NAVIGATION_OBSERVATION", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryLarge",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        XCTAssertTrue(UITestConditions.exists(node(app, "rag-conversation-screen")))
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

    /// Measure an older citation across two real source returns, with a real reader drag between them.
    @MainActor
    func testOlderCitationFollowsTheReaderAcrossSourceReturns() throws {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "ai-feature-visit-questions",
            "-OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE", "synthetic",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])
        submitSourceQuestion(app)
        let citations = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "원문 근거 열기"))
        let citation = citations.firstMatch
        XCTAssertTrue(UITestConditions.exists(citation))
        submitSourceQuestion(app, text: "Synthetic transcript scroll filler")
        let tail = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Synthetic transcript end marker.")).firstMatch
        XCTAssertTrue(UITestConditions.exists(tail))
        XCTAssertEqual(citations.count, 1)

        let scroll = app.scrollViews["rag-conversation-history"]
        XCTAssertTrue(UITestConditions.exists(scroll))
        if app.keyboards.firstMatch.exists {
            // An unhandled touch on transcript padding dismisses the composer keyboard.
            scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.04, dy: 0.2)).tap()
            let dismissed = XCTNSPredicateExpectation(
                predicate: NSPredicate { _, _ in !app.keyboards.firstMatch.exists },
                object: nil,
            )
            XCTAssertEqual(UITestConditions.wait(for: [dismissed]), .completed)
        }
        _ = try XCTUnwrap(FormUITestConditions.reveal(citation, in: app, scrollID: "rag-conversation-history", towardTop: true))
        let latest = node(app, "conversation-jump-latest")
        XCTAssertTrue(UITestConditions.exists(latest), "The source is reachable from an older reading position")
        let first = try citationOffset(citation, in: scroll)
        let returned = try observeSourceReturn(app, citation: citation, scroll: scroll, from: first)

        // Move the same marker toward the viewport center so it stays measurable after the drag.
        let unit = returned / scroll.frame.height
        let direction: CGFloat = unit > 0.5 ? -1 : 1
        let start = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.48, dy: 0.48))
        let end = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.48, dy: 0.48 + direction * 0.18))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.2)
        let dragged = try citationOffset(citation, in: scroll)
        XCTAssertGreaterThan(abs(dragged - returned), 1, "The new reader drag must select a distinct offset")
        XCTAssertTrue(latest.exists)
        let returnedAfterDrag = try observeSourceReturn(app, citation: citation, scroll: scroll, from: dragged)
        XCTAssertGreaterThan(abs(returnedAfterDrag - first), 1)

        let geometry = ["first": first, "returned": returned, "dragged": dragged, "returnedAfterDrag": returnedAfterDrag]
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: geometry), uniformTypeIdentifier: "public.json")
        attachment.name = "conversation-source-return-anchor"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    private func citationOffset(_ citation: XCUIElement, in scroll: XCUIElement) throws -> CGFloat {
        let frame = citation.frame
        let viewport = scroll.frame
        guard citation.exists, citation.isHittable, FormScrollGeometry.valid(frame),
              FormScrollGeometry.valid(viewport), viewport.intersects(frame)
        else { throw SourceAnchorUnavailable() }
        return frame.minY - viewport.minY
    }

    private struct SourceAnchorUnavailable: Error {}

    @MainActor
    private func observeSourceReturn(_ app: XCUIApplication, citation: XCUIElement, scroll: XCUIElement,
                                     from offset: CGFloat) throws -> CGFloat
    {
        citation.tap()
        NavigationUITestConditions.route(app, markers: ["ai-feature-source-detail"])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["rag-conversation-screen"])
        let returned = try citationOffset(citation, in: scroll)
        XCTAssertEqual(returned, offset, accuracy: 1, "Back must preserve the same visible citation position")
        return returned
    }

    @MainActor
    private func submitSourceQuestion(_ app: XCUIApplication, text: String = "source") {
        let input = node(app, "rag-conversation-input")
        XCTAssertTrue(UITestConditions.exists(input) && input.isHittable)
        input.tap()
        input.typeText(text)
        let send = node(app, "rag-conversation-send")
        XCTAssertTrue(send.exists && send.isHittable)
        send.tap()
    }

    @MainActor
    private func node(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        UITestConditions.element(app, id)
    }
}
