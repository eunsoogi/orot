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
