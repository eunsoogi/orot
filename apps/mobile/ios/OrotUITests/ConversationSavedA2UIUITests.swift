import XCTest

/// Open the production History route against two synthetic rows written into the real archive.
@MainActor
final class ConversationSavedA2UIUITests: OrotFailFastTestCase {
    func testSavedPreviewIsReadOnlyAndLegacyActionFallsBackToFullText() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "conversation-saved-a2ui", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }

        let receipt = app.staticTexts["saved-layout-fixture-receipt"]
        XCTAssertTrue(UITestConditions.exists(receipt))
        XCTAssertTrue(FixtureSetupUITestConditions.appears(UITestConditions.element(app, "rag-conversation-screen"), in: app), receipt.label)
        let historyAction = app.buttons["conversation-composer-history"]
        XCTAssertTrue(UITestConditions.exists(historyAction) && historyAction.isHittable)
        historyAction.tap()
        let routeID = "conversation-read-only-transcript"
        let historyID = "rag-conversation-history"
        NavigationUITestConditions.route(app, markers: [routeID])

        let route = UITestConditions.element(app, routeID)
        // Resolve both native markers in the same window. The route's React view
        // and its scroll view do not have to be parent and child in the AX tree.
        let owner = try FormWindowOwnership.resolveStage(app, observed: nil, required: [routeID, historyID])
        let history = owner.descendants(matching: .any).matching(identifier: historyID).element
        let routeFrame = route.frame
        let historyFrame = history.frame
        XCTAssertTrue(FormScrollGeometry.valid(historyFrame) && routeFrame.insetBy(dx: -1, dy: -1).contains(historyFrame))
        let inputs = app.descendants(matching: .any).matching(identifier: "rag-conversation-input")
        XCTAssertFalse(route.descendants(matching: .any).matching(identifier: "rag-conversation-input").firstMatch.exists)
        XCTAssertFalse(inputs.allElementsBoundByIndex.contains(where: \.isHittable))
        let columnID = "conversation-a2ui-column"
        let layouts = history.descendants(matching: .any).matching(identifier: columnID)
        let layout = layouts.element
        XCTAssertTrue(UITestConditions.exists(layout))
        XCTAssertEqual(layouts.count, 1)
        // Fabric can project the paragraph labels beside the structural marker.
        // Scope their native text leaves to the reply body that owns that marker.
        let body = history.descendants(matching: .any).matching(identifier: "conversation-message-body")
            .containing(.any, identifier: columnID).firstMatch
        XCTAssertTrue(UITestConditions.exists(body))
        let first = try paragraphLeaf("Synthetic first paragraph.", in: body)
        let second = try paragraphLeaf("Synthetic second paragraph.", in: body)
        // Screen coordinates are comparable only after revealing the whole column in one viewport.
        let columnFrame = try XCTUnwrap(FormUITestConditions.reveal(layout, in: app, scroll: history, towardTop: true, requireHittable: false))
        let firstFrame = first.frame
        let secondFrame = second.frame
        XCTAssertFalse(firstFrame.isEmpty || secondFrame.isEmpty)
        XCTAssertTrue(columnFrame.contains(firstFrame) && columnFrame.contains(secondFrame))
        XCTAssertLessThan(firstFrame.minY, secondFrame.minY)
        XCTAssertEqual(body.buttons.count, 0)
        XCTAssertEqual(body.links.count, 0)

        let fallbackText = "Original synthetic opening.\n\nOriginal synthetic ending."
        // Fabric also exposes a nested text leaf with the same label. Use the
        // identified answer body so geometry and controls belong to this reply.
        let fallbackBodies = history.staticTexts.matching(identifier: "rag-conversation-answer-body")
            .matching(NSPredicate(format: "label BEGINSWITH %@", "Original synthetic opening."))
        XCTAssertEqual(fallbackBodies.count, 1)
        let fallback = fallbackBodies.element
        XCTAssertEqual(fallback.label.split(whereSeparator: \.isWhitespace), fallbackText.split(whereSeparator: \.isWhitespace))
        // Answer bodies share an identifier. Recheck the exact fallback inside
        // the verified History window instead of resolving its generic ID again.
        let fallbackFrame = FormUITestConditions.reveal(fallback, in: app, scroll: history, requireHittable: false, windowResolver: {
            guard owner.exists,
                  owner.descendants(matching: .any).matching(identifier: routeID).count == 1,
                  fallbackBodies.count == 1
            else { return nil }
            return owner
        })
        XCTAssertNotNil(fallbackFrame)
        XCTAssertEqual(fallback.buttons.count, 0)
        XCTAssertEqual(history.links.count, 0)
        XCTAssertFalse(history.buttons["https://example.invalid"].exists)
        // Exercise the displayed fallback, then read the app-side receipt after native idleness.
        fallback.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertEqual(receipt.label, "ready; source=0; link=0; send=0")
        let evidence = XCTAttachment(string: receipt.label)
        evidence.name = "saved-a2ui-read-only-invocations"
        evidence.lifetime = .keepAlways
        add(evidence)
    }

    /// Measure the accessible text leaf instead of its duplicate Fabric paragraph container.
    private func paragraphLeaf(_ label: String, in body: XCUIElement) throws -> XCUIElement {
        let predicate = NSPredicate(format: "label == %@", label)
        let projections = body.staticTexts.matching(predicate)
        let leaves = projections.firstMatch.staticTexts.matching(predicate)
        XCTAssertEqual(projections.count, 2)
        XCTAssertEqual(leaves.count, 1)
        let leaf = leaves.firstMatch
        return try XCTUnwrap(UITestConditions.exists(leaf) ? leaf : nil, "Missing native paragraph leaf: \(label)")
    }
}
