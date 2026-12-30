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
