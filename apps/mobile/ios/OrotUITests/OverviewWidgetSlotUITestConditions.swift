import UIKit
import XCTest

/// Checks any number of cards against an independent copy of the two layout rules, from native frames.
@MainActor
enum OverviewWidgetSlotUITestConditions {
    private typealias Drag = OverviewWidgetDragUITestConditions
    private static let columnGap: CGFloat = 14, rowGap: CGFloat = 16

    /// The saved synthetic heart rate must be on screen, not only laid out, in every new process.
    static func assertHeartReading(_ app: XCUIApplication) {
        let value = UITestConditions.element(app, "overview-fixture-ordinary-heart-value")
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in value.exists && value.label.contains("66") }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [shown], on: [value]), .completed, "The heart card must show its saved 66 BPM reading")
    }

    static func assertOrder(_ app: XCUIApplication, _ expected: [String]) {
        var last = "no native frames"
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let value = Drag.observation(app), value["activeCount"] as? Int == 0, value["markerCount"] as? Int == 0 else { return false }
            last = "\(value["tiles"] ?? "none")"
            return (try? matches(expected, frames: frames(value), grid: Drag.rect(value, "grid"))) == true
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [settled], on: [UITestConditions.element(app, "navigation-test-observation")]), .completed, "Expected \(expected), got \(last)")
    }

    /// Hold the card over another one, compare the painted slot while the finger is still down, then release.
    static func drop(_ app: XCUIApplication, _ choice: String, onto target: String, expected: [String], testCase: XCTestCase) throws {
        let g = try geometry(app, choice, target)
        let started = Date().timeIntervalSince1970 * 1000
        g.coordinate(app, g.pickup).press(forDuration: 0.65, thenDragTo: g.coordinate(app, g.target), withVelocity: .slow, thenHoldForDuration: 1.6)
        let name = "widget-\(choice)-onto-\(target)"
        let report = try Drag.assertTerminal(app, started: started, state: .ended, choice: choice, name: name, testCase: testCase)
        let sample = try XCTUnwrap(held(report, choice, at: g.target, frame: g.frame, since: started).last, "No native sample over the target slot")
        var painted = try frames(sample)
        painted[choice] = try Drag.rect(sample, "marker")
        XCTAssertEqual(sample["markerCount"] as? Int, 1)
        XCTAssertEqual(sample["liftAboveMarker"] as? Bool, true)
        XCTAssertTrue(try matches(expected, frames: painted, grid: Drag.rect(sample, "grid")), "Painted slot does not match \(expected): \(painted)")
        assertOrder(app, expected)
        Drag.capture(app, name: name, testCase: testCase)
    }

    /// Two fingers that land together must never pick a card up. XCUITest cannot add a finger to a hold that already began.
    static func pinch(_ app: XCUIApplication, choice: String, order: [String]) throws {
        _ = try geometry(app, choice, choice)
        let started = Date().timeIntervalSince1970 * 1000
        element(app, choice).pinch(withScale: 0.5, velocity: -0.4)
        let finished = Date().timeIntervalSince1970 * 1000
        XCTAssertGreaterThan(finished - started, 800, "The two fingers must stay longer than the 0.4 second hold")
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in (Drag.observation(app)?["atMs"] as? Double ?? 0) > finished }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [settled], on: [UITestConditions.element(app, "navigation-test-observation")]), .completed)
        let events = Drag.observation(app)?["events"] as? [[String: Any]]
        XCTAssertEqual(events?.filter { ($0["atMs"] as? Double ?? 0) >= started }.count, 0, "Two fingers started a drag")
        assertOrder(app, order)
    }

    /// A finger that rests at the top edge scrolls the page under the lifted card. Release above the grid stores nothing.
    static func scrollAtTopEdge(_ app: XCUIApplication, choice: String, order: [String], testCase: XCTestCase) throws {
        let g = try geometry(app, choice, choice)
        let before = try Drag.rect(XCTUnwrap(Drag.observation(app)), "grid")
        let page = UITestConditions.element(app, "navigation-route-scroll").scrollViews.firstMatch.frame
        XCTAssertLessThan(UITestConditions.element(app, "overview-screen").frame.minY, page.minY - 60, "The page needs room to scroll")
        let edge = CGPoint(x: g.pickup.x, y: page.minY + 12)
        let started = Date().timeIntervalSince1970 * 1000
        g.coordinate(app, g.pickup).press(forDuration: 0.65, thenDragTo: g.coordinate(app, edge), withVelocity: .slow, thenHoldForDuration: 6)
        let report = try Drag.assertTerminal(app, started: started, state: .ended, choice: choice, name: "widget-edge-scroll", testCase: testCase)
        let resting = held(report, choice, at: edge, frame: g.frame, since: started)
        let last = try XCTUnwrap(resting.last, "No native sample at the edge")
        XCTAssertGreaterThan(try Drag.rect(last, "grid").minY - before.minY, 40, "Holding at the edge must scroll the page")
        XCTAssertGreaterThan(try Drag.rect(last, "grid").minY, edge.y, "The finger must end above the grid")
        let grips = try resting.map { try ($0["pointY"] as? Double ?? .infinity) - Drag.rect($0, "lift").minY }
        XCTAssertLessThanOrEqual(try XCTUnwrap(grips.max()) - XCTUnwrap(grips.min()), 14, "The card must stay under the finger while the page moves")
        assertOrder(app, order)
    }

    /// The test build cancels the active recognizer one second into the hold, over a slot that would change the order.
    /// This is UIKit's own cancelled state. A call or Control Center taking the touch away stays a device check.
    static func cancel(_ app: XCUIApplication, _ choice: String, over target: String, order: [String], testCase: XCTestCase) throws {
        let g = try geometry(app, choice, target)
        let started = Date().timeIntervalSince1970 * 1000
        g.coordinate(app, g.pickup).press(forDuration: 0.65, thenDragTo: g.coordinate(app, g.target), withVelocity: .slow, thenHoldForDuration: 2.5)
        let report = try Drag.assertTerminal(app, started: started, state: .cancelled, choice: choice, name: "widget-cancelled", testCase: testCase)
        let samples = (report["samples"] as? [[String: Any]] ?? []).filter { ($0["atMs"] as? Double ?? 0) >= started }
        XCTAssertTrue(samples.contains { $0["markerCount"] as? Int == 1 }, "The slot must have been visible before the cancel")
        let events = (report["events"] as? [[String: Any]] ?? []).filter { ($0["atMs"] as? Double ?? 0) >= started }
        XCTAssertFalse(events.contains { $0["state"] as? Int == UIGestureRecognizer.State.ended.rawValue }, "A cancelled hold must not also end")
        assertOrder(app, order)
        assertHeartReading(app)
    }

    private static func geometry(_ app: XCUIApplication, _ choice: String, _ target: String) throws -> Drag.Geometry {
        // Reveal the neighbour first, so that both whole cards are above the composer.
        _ = try Drag.geometry(app, from: element(app, target), to: element(app, target))
        return try Drag.geometry(app, from: element(app, choice), to: element(app, target))
    }

    /// The shared reveal knows these two cards, so a third card is only ever a neighbour.
    private static func element(_ app: XCUIApplication, _ choice: String) -> XCUIElement {
        UITestConditions.element(app, choice == "heartRate" ? "overview-heart-panel" : "overview-metric-\(choice)")
    }

    private static func held(_ report: [String: Any], _ choice: String, at point: CGPoint, frame: CGRect, since started: Double) -> [[String: Any]] {
        (report["samples"] as? [[String: Any]] ?? []).filter { sample in
            (sample["atMs"] as? Double ?? 0) >= started && sample["choice"] as? String == choice &&
                abs((sample["pointX"] as? Double ?? -.infinity) - (point.x - frame.minX)) <= 8 &&
                abs((sample["pointY"] as? Double ?? -.infinity) - (point.y - frame.minY)) <= 8
        }
    }

    private static func frames(_ value: [String: Any]) throws -> [String: CGRect] {
        let tiles = try XCTUnwrap(value["tiles"] as? [String: Any])
        return try Dictionary(uniqueKeysWithValues: tiles.keys.map { try ($0, Drag.rect(tiles, $0)) })
    }

    /// One column stacks the cards. Two columns put each next card in the shorter column, left first on a tie.
    private static func matches(_ order: [String], frames: [String: CGRect], grid: CGRect) -> Bool {
        guard frames.count == order.count, let width = frames.values.map(\.width).max() else { return false }
        var tops: [CGFloat] = width < grid.width - 1 ? [0, 0] : [0]
        return order.allSatisfy { choice in
            guard let frame = frames[choice] else { return false }
            let column = tops.count == 2 && tops[1] < tops[0] ? 1 : 0
            let expected = CGRect(x: grid.minX + CGFloat(column) * (width + columnGap), y: grid.minY + tops[column], width: width, height: frame.height)
            tops[column] += frame.height + rowGap
            return FormScrollGeometry.stableStageFrame(frame, expected)
        }
    }
}
