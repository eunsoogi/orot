import XCTest

/// Exercises only the completed local synthetic reply on the real native surface.
@MainActor
final class ConversationA2UIAccessibilityUITests: OrotFailFastTestCase {
    private let standardSize = "UICTContentSizeCategoryL"
    private let largestSize = "UICTContentSizeCategoryAccessibilityXXXL"
    private let firstLabel = "합성 첫 번째 문장"
    private let secondLabel = "합성 두 번째 문장"

    func testCompletedReplyAccessibilityLayoutScalesWithDynamicType() throws {
        let standard = try observeLayout(size: standardSize)
        let large = try observeLayout(size: largestSize)
        XCTAssertEqual(standard.window.width, large.window.width, accuracy: 1)
        XCTAssertEqual(standard.window.height, large.window.height, accuracy: 1)
        XCTAssertGreaterThan(large.first.height, standard.first.height)
        XCTAssertGreaterThan(large.second.height, standard.second.height)
    }

    /// The UIKit probe supplies the active category and window frame for each launch.
    private func observeLayout(size: String) throws -> (window: CGRect, first: CGRect, second: CGRect) {
        let requestedAt = Date().timeIntervalSince1970 * 1000
        let app = launch(size: size)
        defer { UITestConditions.terminateStandaloneApp(app) }
        let marker = UITestConditions.element(app, "navigation-test-observation")
        var nativeWindow: [String: Any]?
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard marker.exists,
                  let report = try? JSONSerialization.jsonObject(with: Data(UITestConditions.text(marker).utf8)) as? [String: Any],
                  let geometry = report["windowGeometry"] as? [String: Any],
                  let sample = geometry["dockControls"] as? [String: Any],
                  let started = sample["sampleStartedAtMs"] as? Double, started >= requestedAt,
                  sample["contentSizeCategory"] is String
            else { return false }
            nativeWindow = sample
            return true
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 15), .completed, "Missing fresh UIKit text-size observation")
        let sample = try XCTUnwrap(nativeWindow)
        XCTAssertEqual(sample["visibleKeyWindowCount"] as? Int, 1)
        XCTAssertEqual(sample["contentSizeCategory"] as? String, size)
        let bounds = try XCTUnwrap(sample["windowFrameInScreen"] as? [String: Double])
        let frame = try CGRect(x: XCTUnwrap(bounds["x"]), y: XCTUnwrap(bounds["y"]), width: XCTUnwrap(bounds["width"]), height: XCTUnwrap(bounds["height"]))
        let reply = try completedReply(in: app, observedWindow: frame)
        try reply.reveal(reply.first, in: app, towardTop: true)
        let first = reply.first.frame
        // Compare both labels in the same viewport before scrolling to check the second hit target.
        XCTAssertLessThanOrEqual(first.maxY, reply.second.frame.minY)
        try reply.reveal(reply.second, in: app, towardTop: false)
        let second = reply.second.frame
        let payload: [String: Any] = ["window": bounds, "contentSizeCategory": size, "firstAXFrame": ViewportObservation.rect(first), "secondAXFrame": ViewportObservation.rect(second)]
        let attachment = try XCTAttachment(data: JSONSerialization.data(withJSONObject: payload), uniformTypeIdentifier: "public.json")
        attachment.name = "completed-a2ui-layout-\(size)"
        attachment.lifetime = .keepAlways
        add(attachment)
        return (frame, first, second)
    }

    private func launch(size: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "conversation-visual",
            "-OROT_TEST_CONVERSATION_A2UI", "YES",
            "-UIPreferredContentSizeCategoryName", size,
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launchArguments += ["-OROT_TEST_NAVIGATION_OBSERVATION", "YES", "-OROT_TEST_NAVIGATION_FOCUS_OBSERVATION", "YES"]
        app.launch()
        return app
    }

    private func completedReply(in app: XCUIApplication, observedWindow: CGRect) throws -> CompletedReply {
        let historyID = "rag-conversation-history"
        let bubbleID = "conversation-assistant-message"
        let columnID = "conversation-a2ui-column"
        // The renderer's structural marker distinguishes the accepted card from plain fallback prose.
        let bubbles = app.descendants(matching: .any).matching(identifier: bubbleID)
        let columns = bubbles.firstMatch.descendants(matching: .any).matching(identifier: columnID)
        try requireLayoutElement(columns.firstMatch, "A2UI column in the completed assistant bubble")
        let owner = try FormWindowOwnership.resolveStage(app, observed: observedWindow, required: [historyID, bubbleID, columnID])
        func element(in container: XCUIElement, _ id: String) -> XCUIElement {
            container.descendants(matching: .any).matching(identifier: id).firstMatch
        }
        let history = element(in: owner, historyID)
        let bubble = element(in: history, bubbleID)
        let composer = element(in: owner, "conversation-floating-composer-overlay")
        try requireLayoutElement(composer, "composer overlay in the reply window")
        // Native AX projects the two paragraph elements beside the column marker under the
        // message body. Require the same body for structure and both exact text labels.
        let body = element(in: bubble, "conversation-message-body")
        XCTAssertEqual(body.descendants(matching: .any).matching(identifier: columnID).count, 1)
        return try CompletedReply(
            owner: owner, history: history, composer: composer,
            first: layoutLabel(firstLabel, in: body), second: layoutLabel(secondLabel, in: body),
        )
    }

    private func layoutLabel(_ name: String, in body: XCUIElement) throws -> XCUIElement {
        let predicate = NSPredicate(format: "label == %@", name)
        let matches = body.staticTexts.matching(predicate)
        let paragraph = matches.firstMatch
        let leaves = paragraph.staticTexts.matching(predicate)
        let leaf = leaves.firstMatch
        try requireLayoutElement(leaf, "native paragraph label ‘\(name)’ in the owned reply")
        // The Fabric paragraph is a container. Measure and hit-test its accessible child.
        XCTAssertEqual(matches.count, 2)
        XCTAssertEqual(leaves.count, 1)
        XCTAssertEqual(leaf.label, name)
        return leaf
    }

    private func requireLayoutElement(_ element: XCUIElement, _ description: String) throws {
        guard element.waitForExistence(timeout: 10) else {
            XCTFail("Missing \(description)")
            throw ReadingTargetError.missingLayoutElement
        }
    }

    @MainActor
    private struct CompletedReply {
        let owner: XCUIElement
        let history: XCUIElement
        let composer: XCUIElement
        let first: XCUIElement
        let second: XCUIElement

        func reveal(_ element: XCUIElement, in app: XCUIApplication, towardTop: Bool) throws {
            _ = try XCTUnwrap(FormUITestConditions.reveal(element, in: app, scroll: history, towardTop: towardTop, keyboardMayBeVisible: false, windowResolver: { owner }))
            try requireVisible(element)
        }

        /// The transcript's AX frame extends behind the composer, so hittability alone cannot prove reachability.
        func requireVisible(_ element: XCUIElement) throws {
            let visible = history.frame.intersection(owner.frame)
            let frame = element.frame
            let composerFrame = composer.frame
            guard element.exists, element.isHittable, FormScrollGeometry.valid(frame), visible.contains(frame), frame.maxY <= composerFrame.minY else {
                XCTFail("Target is not reachable in the transcript: target=\(frame), viewport=\(visible), composer=\(composerFrame)")
                throw ReadingTargetError.notVisible
            }
        }
    }

    private enum ReadingTargetError: Error {
        case missingLayoutElement
        case notVisible
    }
}
