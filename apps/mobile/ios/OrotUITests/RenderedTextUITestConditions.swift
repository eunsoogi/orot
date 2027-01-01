import XCTest

/// Reads text that the user must see: its exact accessible text and its place on the screen.
/// That the letters are painted is not proved here.
@MainActor
enum RenderedTextUITestConditions {
    struct Sample {
        let frame: CGRect
        let appFrame: CGRect
        let text: String
    }

    /// Keep the text and the geometry from the same settled observation.
    static func sample(_ element: XCUIElement, in app: XCUIApplication) -> Sample {
        Sample(frame: element.frame, appFrame: app.frame, text: UITestConditions.text(element))
    }

    /// Static text may have no activation point, so do not infer visibility from hittability.
    static func verify(_ element: XCUIElement, equals expected: String, in app: XCUIApplication) {
        XCTAssertTrue(element.exists)
        verify(sample(element, in: app), equals: expected)
    }

    static func verify(_ sample: Sample, equals expected: String) {
        XCTAssertEqual(sample.text, expected)
        verifyVisibleFrame(sample)
    }

    /// Layout can wrap a receipt, so compare its words in order. The words include the spoken context.
    static func verify(_ sample: Sample, words expected: String) {
        XCTAssertEqual(sample.text.split(whereSeparator: \.isWhitespace), expected.split(whereSeparator: \.isWhitespace))
        verifyVisibleFrame(sample)
    }

    static func verifyVisibleFrame(_ sample: Sample) {
        XCTAssertFalse(sample.frame.isEmpty)
        XCTAssertFalse(sample.appFrame.isEmpty)
        // One point allows native rounding at the edge of the screen.
        XCTAssertTrue(sample.appFrame.insetBy(dx: -1, dy: -1).contains(sample.frame), "Frame \(sample.frame), screen \(sample.appFrame)")
    }
}

/// The notice below the message field, over messages that are scrolled behind it.
@MainActor
enum ConversationNoticeUITestConditions {
    static let text = "AI 답변은 진료를 대신하지 않아요."
    private static let bubbles = ["question": "conversation-user-message", "answer": "conversation-assistant-message"]

    /// Four synthetic turns, then the transcript under the notice with the keyboard open and closed.
    /// The native host check owns the contrast and what the material leaves of a message.
    static func verify(largestText: Bool) {
        let app = XCUIApplication()
        let category = largestText ? "UICTContentSizeCategoryAccessibilityXXXL" : "UICTContentSizeCategoryL"
        app.launchArguments = ["-OROT_TEST_SCENARIO", "conversation-visual", "-UIPreferredContentSizeCategoryName", category, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        defer { UITestConditions.terminateStandaloneApp(app) }
        let input = UITestConditions.element(app, "rag-conversation-input")
        let citations = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "원문 근거 열기"))
        for turn in 0 ..< 4 {
            XCTAssertTrue(UITestConditions.exists(input) && input.isHittable)
            input.tap()
            input.typeText("Synthetic question \(turn)")
            app.buttons.matching(identifier: "rag-conversation-send").firstMatch.tap()
            XCTAssertTrue(UITestConditions.exists(citations.element(boundBy: turn)))
        }
        for keyboard in [true, false] {
            if keyboard {
                input.tap()
                ConversationComposerDockUITestConditions.waitForVisibleKeyboard(in: app)
            } else {
                // The page gutter holds no control, so this tap only ends editing.
                let history = UITestConditions.element(app, "rag-conversation-history")
                app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: history.frame.minX + 6, dy: history.frame.minY + 40)).tap()
                let keys = app.keyboards.firstMatch
                let closed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !keys.exists }, object: nil)
                XCTAssertEqual(UITestConditions.wait(for: [closed], on: [history]), .completed, "The keyboard stayed open")
            }
            scroll(app, name: "\(largestText ? "largest" : "normal")-keyboard-\(keyboard ? "open" : "closed")")
        }
    }

    /// Drags back through the transcript until a question, an answer and no message have each been behind the notice.
    private static func scroll(_ app: XCUIApplication, name: String) {
        let notice = app.staticTexts.matching(NSPredicate(format: "label == %@", text)).firstMatch
        let field = UITestConditions.element(app, "rag-conversation-composer-field")
        let history = UITestConditions.element(app, "rag-conversation-history")
        let latest = app.buttons.matching(identifier: "conversation-jump-latest").firstMatch
        if latest.exists, latest.isHittable {
            latest.tap()
        }
        XCTAssertTrue(UITestConditions.exists(notice))
        var missing: Set = ["question", "answer", "none"]
        for _ in 0 ..< 60 where !missing.isEmpty {
            XCTAssertGreaterThanOrEqual(notice.frame.minY, field.frame.maxY)
            let behind = bubbles.first { app.descendants(matching: .any).matching(identifier: $0.value).allElementsBoundByIndex.contains { $0.frame.intersection(notice.frame).height > notice.frame.height / 2 } }?.key
            if missing.remove(behind ?? "none") != nil {
                RenderedTextUITestConditions.verify(notice, equals: text, in: app)
            }
            let from = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: history.frame.minX + 6, dy: field.frame.minY - 60))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 36)), withVelocity: .slow, thenHoldForDuration: 0.1)
        }
        XCTAssertTrue(missing.isEmpty, "\(name): never behind the notice: \(missing.sorted())")
    }
}
