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
        // Fabric can also expose a child with the listening label.
        let statuses = app.staticTexts.matching(NSPredicate(format: "identifier == %@", "voice-call-status"))
        let listening = statuses.matching(NSPredicate(format: "label == %@", "듣고 있어요. 잠시 멈추면 답변을 준비해요."))
        let names = app.staticTexts.matching(identifier: "voice-call-assistant-name")
        let transcript = UITestConditions.element(app, "voice-transcript-scroll")
        let end = app.buttons["voice-call-end"]
        guard UITestConditions.exists(listening.element), statuses.count == 1, UITestConditions.exists(transcript),
              UITestConditions.exists(end), names.count == 1
        else {
            XCTFail("Live transcript did not become ready in listening")
            return
        }
        let window = try FormWindowOwnership.resolveStage(
            app, observed: nil,
            required: ["voice-call-screen", "voice-call-assistant-name", "voice-transcript-scroll", "voice-call-end"],
        ).frame
        XCTAssertGreaterThan(window.width, window.height)
        XCTAssertGreaterThanOrEqual(min(window.width, window.height), 650)
        let viewport = transcript.frame
        let fixedName = names.element.frame
        let fixedEnd = end.frame
        XCTAssertTrue(window.contains(fixedName) && !fixedName.isEmpty)
        func row(_ number: Int) -> XCUIElementQuery {
            transcript.descendants(matching: .any)
                .matching(identifier: "voice-transcript-line")
                .matching(NSPredicate(format: "label ENDSWITH %@", "Synthetic transcript line \(number) with readable content"))
        }
        func isReadable(_ query: XCUIElementQuery) -> Bool {
            guard query.count == 1 else { return false }
            let frame = query.element.frame
            return !frame.isEmpty && viewport.insetBy(dx: -1, dy: -1).contains(frame)
        }
        let newest = row(12)
        let oldest = row(1)
        XCTAssertTrue(isReadable(newest), "Latest transcript row is clipped or missing")
        XCTAssertFalse(isReadable(oldest), "The transcript must overflow before the drag")
        // Only the transcript should move when the reader returns to its oldest row.
        for _ in 0 ..< 8 {
            if isReadable(oldest) {
                break
            }
            transcript.swipeDown()
        }
        XCTAssertTrue(isReadable(oldest), "Oldest transcript row is clipped or unreachable")
        XCTAssertFalse(isReadable(newest), "Transcript did not scroll away from the latest row")
        XCTAssertEqual(listening.count, 1)
        XCTAssertEqual(transcript.frame, viewport)
        XCTAssertEqual(names.count, 1)
        XCTAssertEqual(names.element.frame, fixedName)
        XCTAssertEqual(end.frame, fixedEnd)
        XCTAssertTrue(end.isHittable)
    }
}
