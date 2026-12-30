import Vision
import XCTest

@MainActor
enum RenderedTextUITestConditions {
    struct Sample {
        let frame: CGRect
        let appFrame: CGRect
        let text: String
        let screenshot: XCUIScreenshot
    }

    /// Keep geometry and compositor pixels from the same settled observation.
    static func sample(_ element: XCUIElement, in app: XCUIApplication) -> Sample {
        Sample(frame: element.frame, appFrame: app.frame, text: UITestConditions.text(element), screenshot: app.screenshot())
    }

    /// Static text may have no activation point. Check its exact accessible text and actual rendered pixels instead of inferring visibility from hittability.
    static func verify(_ element: XCUIElement, equals expected: String, in app: XCUIApplication, testCase: XCTestCase) throws {
        XCTAssertTrue(element.exists)
        try verify(sample(element, in: app), equals: expected, attachmentName: "rendered-synthetic-review-question", testCase: testCase)
    }

    static func verify(_ sample: Sample, equals expected: String, accessibleText: String? = nil, ocrAlternative: String? = nil, attachmentName: String, testCase: XCTestCase) throws {
        let screenshot = sample.screenshot
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = attachmentName
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
        // A receipt can add spoken context around the text actually painted on screen.
        if let accessibleText {
            XCTAssertEqual(sample.text.split(whereSeparator: \.isWhitespace), accessibleText.split(whereSeparator: \.isWhitespace))
        } else {
            XCTAssertEqual(sample.text, expected)
        }
        let strings = try recognizedText(in: sample)
        /// Layout can wrap or split OCR words. The separate accessible-text assertion retains exact punctuation and spaces.
        func compact(_ value: String) -> String {
            value.components(separatedBy: .whitespacesAndNewlines).joined()
        }
        // Vision can read a painted middle dot as a bullet. Any alternative still compares the entire OCR sample.
        let observed = compact(strings.joined(separator: " "))
        if let ocrAlternative {
            XCTAssertTrue([compact(expected), compact(ocrAlternative)].contains(observed), "Observed rendered text: \(strings)")
        } else {
            XCTAssertEqual(observed, compact(expected), "Observed rendered text: \(strings)")
        }
    }

    /// OCR is confined to the native frame captured with these compositor pixels.
    static func recognizedText(in sample: Sample) throws -> [String] {
        let applicationFrame = sample.appFrame
        XCTAssertFalse(sample.frame.isEmpty)
        XCTAssertFalse(applicationFrame.isEmpty)
        let cgImage = try XCTUnwrap(sample.screenshot.image.cgImage)
        let scaleX = CGFloat(cgImage.width) / applicationFrame.width
        let scaleY = CGFloat(cgImage.height) / applicationFrame.height
        let frame = sample.frame.offsetBy(dx: -applicationFrame.minX, dy: -applicationFrame.minY)
        let crop = CGRect(x: frame.minX * scaleX, y: frame.minY * scaleY,
                          width: frame.width * scaleX, height: frame.height * scaleY)
        let image = try XCTUnwrap(cgImage.cropping(to: crop))
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["ko-KR", "en-US"]
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: image).perform([request])
        return request.results?.compactMap { $0.topCandidates(1).first?.string } ?? []
    }
}

/// The notice below the message field, over messages that are scrolled behind it.
@MainActor
enum ConversationNoticeUITestConditions {
    static let text = "AI 답변은 진료를 대신하지 않아요."
    private static let bubbles = ["question": "conversation-user-message", "answer": "conversation-assistant-message"]

    /// Four synthetic turns, then both appearances with the keyboard open and closed.
    static func verify(largestText: Bool, testCase: XCTestCase) throws {
        let app = XCUIApplication()
        let category = largestText ? "UICTContentSizeCategoryAccessibilityXXXL" : "UICTContentSizeCategoryL"
        app.launchArguments = ["-OROT_TEST_SCENARIO", "conversation-visual", "-UIPreferredContentSizeCategoryName", category, "-AppleLanguages", "(en)", "-AppleLocale", "en_US"] + AppearanceUITestConditions.observationArguments
        app.launch()
        var original: AppearanceUITestConditions.Snapshot?
        defer {
            if let original {
                do { try AppearanceUITestConditions.restore(original, returningTo: app, testCase: testCase) } catch { XCTFail("Could not restore the appearance: \(error)") }
            }
            UITestConditions.terminateStandaloneApp(app)
        }
        let input = UITestConditions.element(app, "rag-conversation-input")
        let citations = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "원문 근거 열기"))
        for turn in 0 ..< 4 {
            XCTAssertTrue(UITestConditions.exists(input) && input.isHittable)
            input.tap()
            input.typeText("Synthetic question \(turn)")
            app.buttons.matching(identifier: "rag-conversation-send").firstMatch.tap()
            XCTAssertTrue(UITestConditions.exists(citations.element(boundBy: turn)))
        }
        for dark in [false, true] {
            _ = try AppearanceUITestConditions.select(dark, returningTo: app, testCase: testCase) { original = original ?? $0 }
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
                try scroll(app, dark: dark, name: "\(largestText ? "largest" : "normal")-\(dark ? "dark" : "light")-keyboard-\(keyboard ? "open" : "closed")", testCase: testCase)
            }
        }
    }

    /// Drags back through the transcript until a question, an answer and no message have each been behind the notice.
    private static func scroll(_ app: XCUIApplication, dark: Bool, name: String, testCase: XCTestCase) throws {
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
                try verifyBacking(notice, dark: dark, in: app, name: "\(name)-\(behind ?? "none")", testCase: testCase)
            }
            let from = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: history.frame.minX + 6, dy: field.frame.minY - 60))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 36)), withVelocity: .slow, thenHoldForDuration: 0.1)
        }
        XCTAssertTrue(missing.isEmpty, "\(name): never behind the notice: \(missing.sorted())")
    }

    /// Only the notice can be read in its own frame, and the material just above its letters contrasts with them.
    private static func verifyBacking(_ notice: XCUIElement, dark: Bool, in app: XCUIApplication, name: String, testCase: XCTestCase) throws {
        let sample = RenderedTextUITestConditions.sample(notice, in: app)
        try RenderedTextUITestConditions.verify(sample, equals: text, attachmentName: "conversation-notice-\(name)", testCase: testCase)
        let image = try XCTUnwrap(sample.screenshot.image.cgImage)
        let scale = CGFloat(image.width) / sample.appFrame.width
        let row = CGRect(x: sample.frame.minX * scale, y: (sample.frame.minY - 2) * scale, width: sample.frame.width * scale, height: 1)
        let strip = try XCTUnwrap(image.cropping(to: row))
        var pixels = [UInt8](repeating: 0, count: strip.width * 4)
        let context = try XCTUnwrap(CGContext(data: &pixels, width: strip.width, height: 1, bitsPerComponent: 8, bytesPerRow: strip.width * 4,
                                              space: XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(strip, in: CGRect(x: 0, y: 0, width: strip.width, height: 1))
        func luminance(_ color: [UInt8]) -> Double {
            let linear = color.map { Double($0) / 255 }.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
        }
        let letters = luminance(dark ? [0xF2, 0xF4, 0xF6] : [0x19, 0x1F, 0x28])
        let lowest = stride(from: 0, to: pixels.count, by: 4).map { index -> Double in
            let backing = luminance(Array(pixels[index ..< index + 3]))
            return (max(letters, backing) + 0.05) / (min(letters, backing) + 0.05)
        }.min() ?? 0
        XCTAssertGreaterThanOrEqual(lowest, 4.5, "\(name): notice contrast")
    }
}
