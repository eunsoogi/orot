import XCTest

final class HealthScrollIndicatorUITests: OrotFailFastTestCase {
    /// Save native frames while dragging; pixel placement remains a separate visual judgment.
    @MainActor
    func testExpandedDarkHealthDataMovingIndicator() throws {
        let device = XCUIDevice.shared
        let original = device.appearance
        device.appearance = .dark
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_SCENARIO", "settings-scroll-indicator"]
        defer { app.terminate(); device.appearance = original }
        app.launch()
        XCTAssertTrue(app.staticTexts["settings-title"].waitForExistence(timeout: 15))
        XCTAssertGreaterThan(app.frame.width, 600, "This witness requires an expanded window")
        app.buttons["settings-open-health-data"].tap()
        XCTAssertTrue(app.staticTexts["health-data-title"].waitForExistence(timeout: 10))
        app.buttons["health-scroll-capture-start"].tap()
        let result = app.staticTexts["health-scroll-capture-result"]
        XCTAssertTrue(result.waitForExistence(timeout: 5))
        let recording = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "recording"), object: result)
        XCTAssertEqual(XCTWaiter.wait(for: [recording], timeout: 5), .completed)
        let scroll = app.scrollViews["health-data-scroll"]
        XCTAssertTrue(scroll.exists)
        let start = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.8))
        let end = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.25))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.2)
        app.buttons["health-scroll-capture-stop"].tap()
        let finished = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label BEGINSWITH %@", "frames="), object: result)
        XCTAssertEqual(XCTWaiter.wait(for: [finished], timeout: 10), .completed)
        let values = Dictionary(uniqueKeysWithValues: result.label.split(separator: ";").compactMap { part -> (String, String)? in
            let pair = part.split(separator: "=", maxSplits: 1)
            return pair.count == 2 ? (String(pair[0]), String(pair[1])) : nil
        })
        XCTAssertEqual(values["appearance"], "dark")
        XCTAssertGreaterThan(Int(values["frames"] ?? "0") ?? 0, 1)
        XCTAssertGreaterThan(Double(values["delta"] ?? "0") ?? 0, 1)
        XCTAssertGreaterThan(Double(values["overflow"] ?? "0") ?? 0, 0)
        let attachment = XCTAttachment(string: result.label)
        attachment.name = "health-scroll-capture-location"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
