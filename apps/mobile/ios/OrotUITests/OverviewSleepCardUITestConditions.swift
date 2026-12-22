import XCTest

/// The Home fixture saves one hour of core sleep, which the product draws as a stage timeline and never as a point chart.
@MainActor
enum OverviewSleepCardUITestConditions {
    /// Wait for the stage reading, then require its values to be readable inside the card.
    static func verifyStages(in card: XCUIElement, app: XCUIApplication) {
        let interval = UITestConditions.element(app, "overview-sleep-interval-core")
        guard interval.waitForExistence(timeout: 20) else {
            let status = UITestConditions.element(app, "overview-metric-status-sleep-message")
            XCTFail("The Sleep card did not show its saved core sleep stage within 20 seconds. "
                + (status.exists ? "It shows the status \"\(status.label)\"." : "It shows no status either.")
                + "\n\(card.debugDescription)")
            return
        }
        XCTAssertTrue(interval.label.hasPrefix("코어 수면, "), interval.label)
        XCTAssertTrue(interval.label.contains("부터") && interval.label.hasSuffix("까지"), interval.label)
        let summary = UITestConditions.element(app, "overview-metric-summary-sleep")
        XCTAssertTrue(summary.label.contains("1시간"), summary.label)
        let duration = UITestConditions.element(app, "overview-sleep-duration-core")
        XCTAssertTrue(duration.exists, card.debugDescription)
        XCTAssertTrue(duration.label.contains("1시간"), duration.label)
        let bounds = card.frame.insetBy(dx: -1, dy: -1)
        for element in [summary, duration, interval] {
            XCTAssertFalse(element.frame.isEmpty, element.debugDescription)
            XCTAssertTrue(bounds.contains(element.frame), "\(element.identifier) \(element.frame) outside \(bounds)")
        }
        // A card with stages shows neither the no-record sentence nor a point chart.
        for identifier in ["overview-metric-status-sleep", "overview-metric-chart-sleep"] {
            XCTAssertFalse(UITestConditions.element(app, identifier).exists, identifier)
        }
    }

    /// Check the readings a revealed Home card shows and keep one screenshot of it.
    static func captureCard(_ card: XCUIElement, in app: XCUIApplication, testCase: XCTestCase) {
        // The heart panel has its own journeys; here its screenshot records the revealed layout.
        if card.identifier != "overview-heart-panel" {
            XCTAssertEqual(card.identifier, "overview-metric-sleep")
            verifyStages(in: card, app: app)
        }
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "\(card.identifier)-readability"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
    }
}
