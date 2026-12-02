import XCTest

/// Observe the fixed Live stack and its independently scrolling synthetic transcript.
@MainActor
final class LiveVoiceExpandedTranscriptUITests: OrotFailFastTestCase {
    func testExpandedLiveStackWithLargeTextAndLongTranscript() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["OROT_LIVE_VOICE_GEOMETRY"] == "expanded",
                          "Select an expanded native viewport")
        let app = XCUIApplication()
        app.launchArguments = [
            "-OROT_E2E_PROBE", "live-voice-geometry",
            "-OROT_LIVE_LONG_TRANSCRIPT", "YES",
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        let previous = XCUIDevice.shared.orientation
        XCUIDevice.shared.orientation = .landscapeRight
        defer {
            UITestConditions.terminateStandaloneApp(app)
            XCUIDevice.shared.orientation = previous
        }
        app.launch()
        let name = app.staticTexts["Synthetic Live assistant"]
        let status = app.staticTexts["음성 대화를 준비하고 있어요."]
        let surface = UITestConditions.element(app, "voice-call-screen")
        let transcript = UITestConditions.element(app, "voice-transcript-scroll")
        let end = app.buttons["voice-call-end"]
        guard UITestConditions.exists(name), UITestConditions.exists(status),
              UITestConditions.exists(transcript), UITestConditions.exists(end) else {
            XCTFail("Live large-text fixture did not become ready")
            return
        }
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThan(window.width, window.height)
        XCTAssertGreaterThanOrEqual(min(window.width, window.height), 650)
        XCTAssertTrue(surface.frame.contains(name.frame))
        XCTAssertTrue(surface.frame.contains(status.frame))
        XCTAssertLessThanOrEqual(name.frame.maxY, status.frame.minY)
        XCTAssertEqual(name.frame.midX, status.frame.midX, accuracy: 2)
        let fixedName = name.frame
        let fixedEnd = end.frame
        let last = transcript.descendants(matching: .any)
            .matching(identifier: "voice-transcript-line")
            .matching(NSPredicate(format: "label CONTAINS %@", "Synthetic transcript line 12"))
            .firstMatch
        let first = transcript.descendants(matching: .any)
            .matching(identifier: "voice-transcript-line")
            .matching(NSPredicate(format: "label CONTAINS %@", "Synthetic transcript line 1 with"))
            .firstMatch
        XCTAssertTrue(last.exists)
        XCTAssertTrue(first.exists)
        XCTAssertTrue(transcript.frame.intersects(last.frame), "Latest transcript row is outside its viewport")
        let original = first.frame
        // Scroll only the transcript until its oldest accessible row is visible.
        for _ in 0 ..< 8 {
            if transcript.frame.intersects(first.frame) { break }
            transcript.swipeDown()
        }
        XCTAssertTrue(transcript.frame.intersects(first.frame), "Oldest transcript row is unreachable")
        XCTAssertNotEqual(first.frame, original)
        XCTAssertEqual(name.frame, fixedName)
        XCTAssertEqual(end.frame, fixedEnd)
        XCTAssertTrue(end.isHittable)
    }
}
