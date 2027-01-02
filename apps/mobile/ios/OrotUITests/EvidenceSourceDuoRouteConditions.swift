import XCTest

/// Keep source navigation and return assertions on the actual visible native route.
extension EvidenceSourceDuoUITests {
    /// Use real root tabs and the existing committed synthetic answer with the user's unsent draft.
    @MainActor
    func verifyKeyboardAfterRootTabReturn(_ app: XCUIApplication) throws {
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
        // UIKit can project the History viewport as an Other sibling of the read-only route.
        // Require both exact identifiers in the same unique AX window, not a ScrollView role.
        let roots = app.descendants(matching: .any).matching(identifier: "conversation-read-only-transcript")
        let histories = app.descendants(matching: .any).matching(identifier: "rag-conversation-history")
        guard roots.count == 1, histories.count == 1 else { throw RouteError.conditionUnsatisfied }
        let readOnly = roots.firstMatch
        let historyScroll = histories.firstMatch
        guard readOnly.exists, historyScroll.exists else { throw RouteError.conditionUnsatisfied }
        let sourceWindow = try FormWindowOwnership.resolveStage(app, observed: nil, required: [readOnly.identifier, historyScroll.identifier, citation.identifier])
        let visible = historyScroll.frame.intersection(readOnly.frame).intersection(sourceWindow.frame)
        XCTAssertTrue(FormScrollGeometry.valid(visible))
        for target in [answer, citation] {
            XCTAssertTrue(visible.insetBy(dx: -1, dy: -1).contains(target.frame))
        }
        // Pair the first post-keyboard rail owner with the terminal AX and native samples.
        try require("History dismisses the Overview keyboard") { !keyboard.exists }
        _ = NavigationUITestConditions.observationSnapshot(app, testCase: self, attachmentName: "history-back-after-keyboard")
        guard app.buttons["navigation-back"].waitForExistence(timeout: 8) else {
            // Preserve the rendered rail alongside the accessibility failure evidence.
            _ = NavigationUITestConditions.observationSnapshot(app, testCase: self, attachmentName: "history-back-native-geometry")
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
        input.tap()
        try requireOverviewDraft(input, send: send, keyboard: keyboard)
    }

    /// Overview owns the stock composer while its History action owns completed replies and citations.
    @MainActor
    func openTranscript(_ app: XCUIApplication) throws {
        let history = node(app, "conversation-composer-history")
        try require("Overview History is reachable") { history.exists && history.isHittable }
        history.tap()
        try requireTranscript(app)
    }

    @MainActor
    func requireSourceDetail(_ app: XCUIApplication) throws {
        let detail = node(app, "ai-feature-source-detail")
        try require("Citation opens source detail") { detail.exists }
    }

    /// The vertical indicator and horizontal menu can borrow rail space while their content owners stay inside the lane.
    @MainActor
    func captureSourceContentBoundary(_ app: XCUIApplication) throws {
        try NavigationGeometryUITestConditions.captureChildBoundary(
            app,
            viewportIDs: ["ai-feature-source-heading", "ai-feature-source-detail-columns-primary", "ai-feature-source-selection-owner", "ai-feature-source-content"],
            testCase: self,
        )
    }

    @MainActor
    func requireTranscript(_ app: XCUIApplication) throws {
        let transcript = node(app, "conversation-read-only-transcript")
        try require("History opens the read-only transcript") { transcript.exists }
    }

    @MainActor
    func requireOverview(_ app: XCUIApplication) throws {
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

    /// Use typed native targets, not a recursive AX walk or a glyph bounding-box heuristic.
    @MainActor
    func settledHistoryCitation(_ app: XCUIApplication, keyboard: XCUIElement, name: String) throws -> XCUIElement {
        let roots = app.descendants(matching: .any).matching(identifier: "conversation-read-only-transcript")
        let histories = app.descendants(matching: .any).matching(identifier: "rag-conversation-history")
        let transcript = roots.firstMatch
        let history = histories.firstMatch
        let answer = history.staticTexts.matching(NSPredicate(
            format: "identifier == %@ AND label CONTAINS %@",
            "rag-conversation-answer-body", "화면 동작 확인을 위한 합성 원문입니다.",
        )).firstMatch
        let matches = history.buttons.matching(NSPredicate(
            format: "identifier MATCHES %@ AND label CONTAINS %@",
            "rag-conversation-message-[0-9]+-citation-[0-9]+", "건강 기록 2026-10-20",
        ))
        let citation = matches.firstMatch
        let end = ProcessInfo.processInfo.systemUptime + 45
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            roots.count == 1 && histories.count == 1 && transcript.exists && history.exists && answer.exists && citation.exists && !keyboard.exists
        }, object: nil)
        let outcome = UITestConditions.wait(for: [ready], on: [transcript, history, answer, citation, keyboard], cancelled: { ProcessInfo.processInfo.systemUptime >= end })
        guard outcome == .completed else {
            attachHistoryOwnershipFailure(app, name: name)
            XCTFail("Native read-only History answer, dated source and closed keyboard were not observed: " + name)
            throw SettledRouteError.unsatisfied
        }
        XCTAssertEqual(matches.count, 1)
        XCTAssertTrue(citation.isEnabled && citation.isHittable)
        let window = try FormWindowOwnership.resolveStage(app, observed: nil, required: [transcript.identifier, history.identifier, citation.identifier])
        let visible = history.frame.intersection(transcript.frame).intersection(window.frame).intersection(app.frame)
        XCTAssertFalse(visible.isNull || visible.isEmpty)
        for element in [answer, citation] {
            let frame = element.frame
            XCTAssertFalse(frame.isEmpty)
            XCTAssertTrue(visible.contains(frame))
        }
        let geometry = XCTAttachment(string: "viewport=\(visible) answer=\(answer.frame) source=\(citation.frame)")
        geometry.name = name + "-native-frames"
        geometry.lifetime = .keepAlways
        add(geometry)
        return citation
    }

    /// Inventory matching owners separately so a retained Overview cannot stand in for History.
    @MainActor
    private func attachHistoryOwnershipFailure(_ app: XCUIApplication, name: String) {
        func matching(_ owner: XCUIElement, identifier: String) -> XCUIElementQuery {
            owner.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@", identifier))
        }

        /// Bound frame reads per query and capture neither draft values nor arbitrary labels.
        func describe(_ label: String, _ query: XCUIElementQuery) -> [String] {
            let count = query.count
            return ["\(label): count=\(count)"] + (0 ..< min(count, 4)).map { index in
                let element = query.element(boundBy: index)
                return "  [\(index)] role=\(element.elementType) frame=\(element.frame)"
            }
        }

        let roots = matching(app, identifier: "conversation-read-only-transcript")
        var lines = describe("read-only History roots", roots)
        for index in 0 ..< min(roots.count, 4) {
            let root = roots.element(boundBy: index)
            let scrolls = matching(root, identifier: "rag-conversation-history")
            lines += describe("History root \(index) scroll candidates", scrolls)
            for scrollIndex in 0 ..< min(scrolls.count, 4) {
                let scroll = scrolls.element(boundBy: scrollIndex)
                lines += describe("  Scroll \(scrollIndex) synthetic answer", scroll.descendants(matching: .any).matching(NSPredicate(
                    format: "identifier == %@ AND label CONTAINS %@",
                    "rag-conversation-answer-body", "화면 동작 확인을 위한 합성 원문입니다.",
                )))
                lines += describe("  Scroll \(scrollIndex) dated citation", scroll.descendants(matching: .any).matching(NSPredicate(
                    format: "identifier MATCHES %@ AND label CONTAINS %@",
                    "rag-conversation-message-[0-9]+-citation-[0-9]+", "건강 기록 2026-10-20",
                )))
            }
        }
        lines += describe("Overview title", matching(app, identifier: "overview-title"))
        lines += describe("Overview composer input", matching(app, identifier: "rag-conversation-input"))
        lines += describe("Overview History action", matching(app, identifier: "conversation-composer-history"))
        lines += describe("Keyboard", app.keyboards)
        let attachment = XCTAttachment(string: lines.joined(separator: "\n"))
        attachment.name = name + "-ownership-failure"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    func settledSourceDetail(_ app: XCUIApplication) throws {
        let source = app.staticTexts["합성 원문 기록: 측정 결과를 저장할 때 남긴 설명입니다."]
        guard source.waitForExistence(timeout: 35) else {
            XCTFail("The actual dated citation did not open its exact synthetic source")
            throw SettledRouteError.unsatisfied
        }
        XCTAssertTrue(!source.frame.isEmpty && app.frame.contains(source.frame))
    }
}
