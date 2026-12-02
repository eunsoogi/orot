import XCTest

/// The returning citation is the same live marker before and after each reader action.
@MainActor
extension EvidenceSourceDuoUITests {
    func testOlderCitationFollowsTheReaderAcrossSourceReturns() throws {
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let (citation, scroll, _) = try prepareScrollableSourceConversation(app)
        let latest = UITestConditions.element(app, "conversation-jump-latest")
        try revealOlderCitation(citation, in: app, scroll: scroll, latest: latest)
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

        try attachSourceReturnGeometry(
            ["first": first, "returned": returned, "dragged": dragged, "returnedAfterDrag": returnedAfterDrag],
            named: "conversation-source-return-anchor",
        )
    }

    /// Use a compact phone with a horizontal status bar for the system scroll-to-top gesture.
    func testStatusBarScrollToTopKeepsTheOlderCitationAcrossSourceReturns() throws {
        let app = XCUIApplication()
        XCUIDevice.shared.orientation = .portrait
        defer { UITestConditions.terminateStandaloneApp(app) }
        let (citation, scroll, tail) = try prepareScrollableSourceConversation(app)
        let latest = UITestConditions.element(app, "conversation-jump-latest")
        try revealOlderCitation(citation, in: app, scroll: scroll, latest: latest)
        let first = try citationOffset(citation, in: scroll)
        _ = try observeSourceReturn(app, citation: citation, scroll: scroll, from: first)

        latest.tap()
        try requireSourceReturnCondition("Jump to Latest moves the older citation out of view") {
            !self.sourceReturnVisible(citation, in: scroll) && self.sourceReturnVisible(tail, in: scroll)
        }
        let statusBar = app.statusBars.firstMatch
        try requireSourceReturnCondition("A real horizontal status bar is available above the transcript") {
            statusBar.exists && FormScrollGeometry.valid(statusBar.frame) &&
                statusBar.frame.width > statusBar.frame.height && statusBar.frame.maxY <= scroll.frame.minY + 1
        }
        // Tap the clock side of the observed bar, away from the center hardware cutout.
        statusBar.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)).tap()
        try requireSourceReturnCondition("The system tap brings the older citation back from the latest rows") {
            self.sourceReturnVisible(citation, in: scroll) && !self.sourceReturnVisible(tail, in: scroll) && latest.exists
        }
        let atTop = try citationOffset(citation, in: scroll)
        let returnedAtTop = try observeSourceReturn(app, citation: citation, scroll: scroll, from: atTop)
        XCTAssertFalse(sourceReturnVisible(tail, in: scroll))
        XCTAssertTrue(latest.isHittable)
        try attachSourceReturnGeometry(
            ["atTop": atTop, "returnedAtTop": returnedAtTop],
            named: "conversation-status-bar-source-return-anchor",
        )
    }

    private func prepareScrollableSourceConversation(_ app: XCUIApplication) throws -> (XCUIElement, XCUIElement, XCUIElement) {
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "ai-feature-visit-questions",
            "-OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE", "synthetic",
            "-OROT_TEST_ASSISTANT_APPEARANCE", "synthetic",
            "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
        ]
        app.launch()
        let seedError = UITestConditions.element(app, "ai-feature-appearance-seed-error")
        let input = FormUITestConditions.multilineInput(app, identifier: "rag-conversation-input")
        try requireSourceReturnCondition("Synthetic appearance is ready for the stock route") {
            seedError.exists || (input.exists && input.isHittable)
        }
        XCTAssertFalse(seedError.exists, "Synthetic appearance preparation failed")
        try NavigationUITestConditions.openTab(app, "conversation", markers: ["rag-conversation-screen"])
        try submitSourceReturnQuestion("source", in: app)
        let citations = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "원문 근거 열기"))
        let citation = citations.firstMatch
        try requireSourceReturnCondition("The first synthetic answer has its real citation") { citation.exists }
        try submitSourceReturnQuestion("Synthetic transcript scroll filler", in: app)
        let tail = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Synthetic transcript end marker.")).firstMatch
        try requireSourceReturnCondition("The long synthetic answer has completed below the citation") { tail.exists }
        XCTAssertEqual(citations.count, 1)

        let scroll = app.scrollViews["rag-conversation-history"]
        try requireSourceReturnCondition("The live transcript owns the scroll surface") { scroll.exists }
        if app.keyboards.firstMatch.exists {
            // A touch on the transcript padding dismisses the keyboard without moving the reader.
            scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.04, dy: 0.2)).tap()
            try requireSourceReturnCondition("The keyboard is dismissed before measuring the viewport") { !app.keyboards.firstMatch.exists }
        }
        return (citation, scroll, tail)
    }

    private func submitSourceReturnQuestion(_ text: String, in app: XCUIApplication) throws {
        let input = FormUITestConditions.multilineInput(app, identifier: "rag-conversation-input")
        try requireSourceReturnCondition("The Conversation input is reachable") { input.exists && input.isHittable }
        input.tap()
        input.typeText(text)
        let send = UITestConditions.element(app, "rag-conversation-send")
        try requireSourceReturnCondition("The synthetic question is ready to send") { send.exists && send.isHittable && send.isEnabled }
        send.tap()
        let stop = UITestConditions.element(app, "rag-conversation-cancel")
        try requireSourceReturnCondition("The synthetic question leaves the composer") {
            (input.value as? String)?.lowercased() != text.lowercased() && !stop.exists
        }
    }

    private func revealOlderCitation(_ citation: XCUIElement, in app: XCUIApplication, scroll: XCUIElement, latest: XCUIElement) throws {
        _ = try XCTUnwrap(FormUITestConditions.reveal(citation, in: app, scroll: scroll, towardTop: true))
        try requireSourceReturnCondition("The source is reachable from an older reading position") { latest.exists && latest.isHittable }
    }

    private func sourceReturnVisible(_ element: XCUIElement, in scroll: XCUIElement) -> Bool {
        guard element.exists && element.isHittable else { return false }
        let frame = element.frame
        let viewport = scroll.frame
        return FormScrollGeometry.valid(frame) && FormScrollGeometry.valid(viewport) && viewport.intersects(frame)
    }

    private func citationOffset(_ citation: XCUIElement, in scroll: XCUIElement) throws -> CGFloat {
        guard sourceReturnVisible(citation, in: scroll) else { throw SourceReturnConditionUnavailable() }
        return citation.frame.minY - scroll.frame.minY
    }

    private func observeSourceReturn(_ app: XCUIApplication, citation: XCUIElement, scroll: XCUIElement, from offset: CGFloat) throws -> CGFloat {
        citation.tap()
        let detail = UITestConditions.element(app, "ai-feature-source-detail")
        try requireSourceReturnCondition("The citation opens the real source detail") { detail.exists }
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        try requireSourceReturnCondition("Back returns to the live citation") { !detail.exists && self.sourceReturnVisible(citation, in: scroll) }
        let returned = try citationOffset(citation, in: scroll)
        XCTAssertEqual(returned, offset, accuracy: 1, "Back must preserve the same visible citation position")
        return returned
    }

    private func attachSourceReturnGeometry(_ geometry: [String: CGFloat], named name: String) throws {
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: geometry), uniformTypeIdentifier: "public.json")
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func requireSourceReturnCondition(_ description: String, _ condition: @escaping () -> Bool) throws {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in condition() }, object: nil)
        guard XCTWaiter.wait(for: [ready], timeout: 12) == .completed else {
            XCTFail(description)
            throw SourceReturnConditionUnavailable()
        }
    }

    private struct SourceReturnConditionUnavailable: Error {}
}
