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
        let receipt = UITestConditions.element(app, "live-voice-geometry-receipt")
        let viewportOwner = UITestConditions.element(app, "voice-transcript-viewport")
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
        let fixedTranscript = transcript.frame
        // The scroll view can extend beyond its owning window, where rows are clipped.
        let viewport = window.intersection(fixedTranscript)
        guard !viewport.isEmpty else {
            XCTFail("The transcript has no visible area in the owning window")
            return
        }
        let fixedName = names.element.frame
        let fixedEnd = end.frame
        XCTAssertTrue(window.contains(fixedName) && !fixedName.isEmpty)
        let longSuffix = "The complete passage should remain visible when this transcript row wraps onto several lines at accessibility text sizes."
        func row(_ number: Int) -> XCUIElementQuery {
            let prefix = "Synthetic transcript line \(number) with readable content"
            let text = number == 1 || number == 12 ? "\(prefix). \(longSuffix)" : prefix
            return transcript.descendants(matching: .any)
                .matching(identifier: "voice-transcript-line")
                .matching(NSPredicate(format: "label ENDSWITH %@", text))
        }
        func isReadable(_ query: XCUIElementQuery) -> Bool {
            guard query.count == 1 else { return false }
            let frame = query.element.frame
            return !frame.isEmpty && viewport.contains(frame)
        }
        let newest = row(12)
        let oldest = row(1)
        let shortNeighbor = row(11)
        func frameDescription(_ query: XCUIElementQuery) -> String {
            let count = query.count
            return count == 1 ? String(describing: query.element.frame) : "match count \(count)"
        }
        func captureGeometry(_ observation: Int) {
            let ax = "window=\(window) viewportHost=\(viewportOwner.frame) scroll=\(transcript.frame) "
                + "latest=\(frameDescription(newest)) oldest=\(frameDescription(oldest))"
            captureTranscriptGeometry(observation, name: names.element, receipt: receipt, ax: ax)
        }
        XCTAssertTrue(isReadable(newest), "Latest transcript row \(frameDescription(newest)) is outside \(viewport)")
        // Compare the real text frames at the same width and Dynamic Type setting.
        guard shortNeighbor.count == 1, newest.count == 1 else {
            XCTFail("Expected both the long and short transcript rows")
            return
        }
        let shortHeight = shortNeighbor.element.frame.height
        XCTAssertGreaterThan(shortHeight, 0)
        XCTAssertGreaterThan(newest.element.frame.height, shortHeight)
        captureTranscript(app, name: "expanded-transcript-latest-wrapped-row")
        XCTAssertFalse(isReadable(oldest), "The transcript must overflow before the drag")
        captureGeometry(1)
        // Only the transcript should move when the reader returns to its oldest row.
        for _ in 0 ..< 8 {
            if isReadable(oldest) {
                break
            }
            transcript.swipeDown()
        }
        XCTAssertTrue(isReadable(oldest), "Oldest transcript row \(frameDescription(oldest)) is outside \(viewport)")
        if oldest.count == 1 {
            XCTAssertGreaterThan(oldest.element.frame.height, shortHeight)
        }
        captureTranscript(app, name: "expanded-transcript-oldest-wrapped-row")
        XCTAssertFalse(isReadable(newest), "Transcript did not scroll away from the latest row")
        XCTAssertEqual(listening.count, 1)
        XCTAssertEqual(transcript.frame, fixedTranscript)
        XCTAssertEqual(names.count, 1)
        XCTAssertEqual(names.element.frame, fixedName)
        XCTAssertEqual(end.frame, fixedEnd)
        XCTAssertTrue(end.isHittable)
        captureGeometry(2)
    }

    /// Attach one fresh UIKit receipt alongside AX frames in the same observation.
    private func captureTranscriptGeometry(_ observation: Int, name: XCUIElement, receipt: XCUIElement, ax: String) {
        var native = "unavailable"
        if name.isHittable, receipt.exists {
            name.tap()
            let fresh = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                let value = UITestConditions.text(receipt)
                guard value.contains("\"observation\":\(observation),") else { return false }
                native = value
                return true
            }, object: nil)
            _ = UITestConditions.wait(for: [fresh], on: [receipt])
        }
        let attachment = XCTAttachment(string: ax + "\n" + native)
        attachment.name = "expanded-transcript-geometry-\(observation)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// Keep pixels for reviewing truncation that the accessibility label and frame cannot expose.
    private func captureTranscript(_ app: XCUIApplication, name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
