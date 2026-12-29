import UIKit
import XCTest

/// Uses the registered Home journey, native gesture input, and the real stored metric editor.
@MainActor
enum OverviewWidgetDragUITestConditions {
    typealias Layout = (width: CGFloat, paired: Bool)

    @MainActor
    struct Geometry {
        let frame: CGRect
        let reading: CGRect
        let visible: CGRect
        let source: CGRect
        let pickup: CGPoint
        let target: CGPoint
        func coordinate(_ app: XCUIApplication, _ point: CGPoint) -> XCUICoordinate {
            // An open Duo reports a turned application frame, and touches placed from the application never reach the app.
            app.windows.firstMatch.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: point.x - frame.minX, dy: point.y - frame.minY))
        }
    }

    static func checkWidgetSlots(_ app: XCUIApplication, prior: Layout?, fixtureLanguage: String, voiceOver: Bool = true, testCase: XCTestCase) throws -> Layout {
        let nodes = app.descendants(matching: .any)
        let hearts = nodes.matching(identifier: "overview-heart-panel"), sleeps = nodes.matching(identifier: "overview-metric-sleep")
        let heart = hearts.firstMatch, sleep = sleeps.firstMatch, grid = UITestConditions.element(app, "overview-metric-grid")
        let rtl = NSParagraphStyle.defaultWritingDirection(forLanguage: fixtureLanguage) == .rightToLeft
        let layout: Layout
        if let prior {
            layout = prior
            let scroll = UITestConditions.element(app, "navigation-route-scroll")
            let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
            OverviewMetricScrollUITestConditions.revealCard(heart, in: app, homeScroll: scroll, navigationOcclusion: navigation.toolbar)
        } else {
            _ = try geometry(app, from: heart, to: sleep)
            OverviewMetricGeometryConditions.verify(app, testCase: testCase)
            layout = (grid.frame.width, abs(sleep.frame.minY - heart.frame.minY) <= 1)
            assertOrder(app, first: sleep, second: heart, grid: grid, layout: layout, rtl: rtl)
            waitForObserver(app)
            try verifyOrdinaryInputAndInvalidDrop(app, heart: heart, sleep: sleep, grid: grid, layout: layout, rtl: rtl, testCase: testCase)
            // A rejected drop must not alter either persisted layout, even after a new process starts.
            app.terminate()
            XCTAssertEqual(app.state, .notRunning)
            app.launch()
            try RoutesAppearanceUITestConditions.prepare(app)
            _ = try geometry(app, from: heart, to: sleep)
            assertOrder(app, first: sleep, second: heart, grid: grid, layout: layout, rtl: rtl)
            waitForObserver(app)
            try drag(app, heart: heart, sleep: sleep, grid: grid, layout: layout, rtl: rtl, leading: true, testCase: testCase)
            try drag(app, heart: heart, sleep: sleep, grid: grid, layout: layout, rtl: rtl, leading: false, testCase: testCase)
            try drag(app, heart: heart, sleep: sleep, grid: grid, layout: layout, rtl: rtl, leading: true, testCase: testCase)
            if voiceOver {
                try verifyVoiceOver(app, heart: heart, sleep: sleep, grid: grid, layout: layout, rtl: rtl, testCase: testCase)
            }
        }
        assertOrder(app, first: heart, second: sleep, grid: grid, layout: layout, rtl: rtl)
        XCTAssertEqual([hearts.count, sleeps.count], [1, 1])
        XCTAssertEqual(nodes.matching(NSPredicate(format: "identifier BEGINSWITH %@", "overview-widget-drag-")).count, 0)
        XCTAssertEqual(UITestConditions.element(app, "overview-metric-summary-sleep").value as? String, "2 / 2")
        capture(app, name: prior == nil ? "widget-dropped" : "widget-cold-reopened", testCase: testCase)
        try verifyEditor(app)
        return layout
    }

    /// The existing two-slot geometry oracle is independent of the production drag calculation.
    private static func cardPrecedes(_ first: CGRect, _ second: CGRect, grid: CGRect, paired: Bool, rtl: Bool) -> Bool {
        let width = paired ? (grid.width - 14) / 2 : grid.width, (leading, trailing) = paired && rtl ? (second, first) : (first, second)
        let start = CGRect(x: grid.minX, y: grid.minY, width: width, height: leading.height)
        let end = CGRect(x: paired ? grid.maxX - width : grid.minX, y: paired ? grid.minY : grid.minY + leading.height + 16, width: width, height: trailing.height)
        return FormScrollGeometry.valid(grid) && max(first.maxY, second.maxY) <= grid.maxY + 1 &&
            FormScrollGeometry.stableStageFrame(leading, start) && FormScrollGeometry.stableStageFrame(trailing, end)
    }

    private static func assertOrder(_ app: XCUIApplication, first: XCUIElement, second: XCUIElement, grid: XCUIElement, layout: Layout, rtl: Bool) {
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard grid.exists, first.exists, second.exists,
                  !UITestConditions.element(app, "overview-widget-insertion-slot").exists else { return false }
            let frame = grid.frame
            return abs(frame.width - layout.width) <= 1 && cardPrecedes(first.frame, second.frame, grid: frame, paired: layout.paired, rtl: rtl)
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [settled], on: [grid, first, second, UITestConditions.element(app, "overview-widget-insertion-slot")]), .completed, "Widget order must settle with no insertion marker")
    }

    /// Use the actual scroller, navigation lane and composer bounds; never drag through an overlay.
    static func geometry(_ app: XCUIApplication, from card: XCUIElement, to target: XCUIElement) throws -> Geometry {
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        OverviewMetricScrollUITestConditions.revealCard(card, in: app, homeScroll: scroll, navigationOcclusion: navigation.toolbar)
        let frame = app.windows.firstMatch.frame
        let unobscured = try XCTUnwrap(OverviewMetricScrollGeometry.unobscuredViewport(
            application: frame, window: frame, route: scroll.frame,
            scroll: scroll.scrollViews.firstMatch.frame, navigationOcclusion: navigation.toolbar.frame,
        ))
        let reading = unobscured.intersection(UITestConditions.element(app, "navigation-content-region").frame)
        let composer = UITestConditions.element(app, "conversation-floating-composer-overlay")
        let visible = CGRect(x: reading.minX + 16, y: reading.minY + 20, width: reading.width - 32,
                             height: min(reading.maxY, composer.frame.minY) - reading.minY - 34)
        let from = card.frame.intersection(visible), to = target.frame.intersection(visible)
        XCTAssertTrue(FormScrollGeometry.valid(from) && FormScrollGeometry.valid(to))
        XCTAssertGreaterThan(min(from.width, from.height, to.width, to.height), 36, "Both card bodies must be visible")
        // Off-center pickup and destination expose a portion of the real gap underneath the moving card.
        return Geometry(frame: frame, reading: reading, visible: visible, source: from,
                        pickup: CGPoint(x: from.minX + from.width * 0.18, y: from.minY + from.height * 0.68),
                        target: CGPoint(x: to.minX + to.width * 0.73, y: to.midY))
    }

    private static func verifyOrdinaryInputAndInvalidDrop(_ app: XCUIApplication, heart: XCUIElement, sleep: XCUIElement, grid: XCUIElement, layout: Layout, rtl: Bool, testCase: XCTestCase) throws {
        var g = try geometry(app, from: heart, to: sleep)
        g.coordinate(app, g.pickup).tap()
        assertOrder(app, first: sleep, second: heart, grid: grid, layout: layout, rtl: rtl)

        let scrollStart = CGPoint(x: g.pickup.x, y: g.source.midY)
        let down = g.visible.maxY - 12, up = g.visible.minY + 12, beforeY = grid.frame.minY
        let content = UITestConditions.element(app, "overview-screen").frame
        let endY = down - scrollStart.y >= 42 && content.minY < g.reading.minY - 5 ? down : up
        XCTAssertGreaterThanOrEqual(abs(endY - scrollStart.y), 42, "Need ordinary body-scroll travel")
        g.coordinate(app, scrollStart).press(forDuration: 0.05, thenDragTo: g.coordinate(app, CGPoint(x: scrollStart.x, y: endY)),
                                             withVelocity: .fast, thenHoldForDuration: 0)
        let moved = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in abs(grid.frame.minY - beforeY) > 5 }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [moved], on: [grid]), .completed, "An ordinary card-body swipe must scroll")
        g = try geometry(app, from: heart, to: sleep)
        assertOrder(app, first: sleep, second: heart, grid: grid, layout: layout, rtl: rtl)

        // A real stationary hold ends without travel. An outside-grid release is a distinct invalid drop, not a native cancel.
        var started = Date().timeIntervalSince1970 * 1000
        g.coordinate(app, g.pickup).press(forDuration: 0.80)
        try assertTerminal(app, started: started, state: .ended, name: "widget-no-travel", testCase: testCase)
        assertOrder(app, first: sleep, second: heart, grid: grid, layout: layout, rtl: rtl)
        g = try geometry(app, from: heart, to: sleep)
        let outside = try XCTUnwrap([grid.frame.minX - 8, grid.frame.maxX + 8].first { g.frame.insetBy(dx: 2, dy: 2).contains(CGPoint(x: $0, y: g.target.y)) })
        XCTAssertFalse(grid.frame.contains(CGPoint(x: outside, y: g.target.y)))
        started = Date().timeIntervalSince1970 * 1000
        g.coordinate(app, g.pickup).press(forDuration: 0.65, thenDragTo: g.coordinate(app, CGPoint(x: outside, y: g.target.y)),
                                          withVelocity: .slow, thenHoldForDuration: 1.0)
        try assertTerminal(app, started: started, state: .ended, name: "widget-invalid-drop", testCase: testCase)
        assertOrder(app, first: sleep, second: heart, grid: grid, layout: layout, rtl: rtl)
    }

    private static func drag(_ app: XCUIApplication, heart: XCUIElement, sleep: XCUIElement, grid: XCUIElement, layout: Layout, rtl: Bool, leading: Bool, testCase: XCTestCase) throws {
        let g = try geometry(app, from: heart, to: sleep), original = heart.frame
        capture(app, name: "widget-before-drag", testCase: testCase)
        let started = Date().timeIntervalSince1970 * 1000
        XCTContext.runActivity(named: "Whole widget body: hold, continuous drag, dwell and release") { _ in
            g.coordinate(app, g.pickup).press(forDuration: 0.65, thenDragTo: g.coordinate(app, g.target), withVelocity: .slow, thenHoldForDuration: 1.60)
        }
        let report = try assertTerminal(app, started: started, state: .ended, name: "widget-painted-\(leading ? "leading" : "trailing")-slot-native", testCase: testCase)
        let samples = try XCTUnwrap(report["samples"] as? [[String: Any]])
        // Match the actual finger's destination while the UIKit recognizer was still active, not the after-drop UI.
        let sample = try XCTUnwrap(samples.last { item in
            (item["atMs"] as? Double ?? 0) >= started && item["choice"] as? String == "heartRate" &&
                abs((item["pointX"] as? Double ?? -.infinity) - (g.target.x - g.frame.minX)) <= 8 &&
                abs((item["pointY"] as? Double ?? -.infinity) - (g.target.y - g.frame.minY)) <= 8
        }, "Missing actual held-destination native sample")
        let marker = try rect(sample, "marker"), nativeGrid = try rect(sample, "grid")
        let lift = try rect(sample, "lift"), other = try rect(sample, "other"), visible = try rect(sample, "visibleMarker")
        XCTAssertEqual(sample["truncated"] as? Bool, false)
        XCTAssertEqual(sample["markerCount"] as? Int, 1)
        XCTAssertEqual(sample["materialCount"] as? Int, 1)
        XCTAssertEqual(sample["tileCount"] as? Int, 2)
        XCTAssertTrue(try FormScrollGeometry.stableStageFrame(marker, rect(sample, "material")))
        XCTAssertEqual(marker.width, original.width, accuracy: 1)
        XCTAssertEqual(marker.height, original.height, accuracy: 1)
        XCTAssertTrue(cardPrecedes(leading ? marker : other, leading ? other : marker, grid: nativeGrid, paired: layout.paired, rtl: rtl))
        XCTAssertEqual((sample["pointX"] as? Double ?? 0) - lift.minX, g.pickup.x - original.minX, accuracy: 3)
        XCTAssertEqual((sample["pointY"] as? Double ?? 0) - lift.minY, g.pickup.y - original.minY, accuracy: 3)
        let overlap = visible.intersection(lift)
        XCTAssertTrue(FormScrollGeometry.valid(visible) && (overlap.isNull || overlap.width * overlap.height < visible.width * visible.height))
        XCTAssertEqual(sample["liftAboveMarker"] as? Bool, true)
        XCTAssertEqual(sample["usesGlassEffect"] as? Bool, true)
        XCTAssertEqual(try XCTUnwrap(sample["opticalRadius"] as? Double), Double(min(28, marker.width / 2, marker.height / 2)), accuracy: 0.5)
        XCTAssertEqual(sample["markerIgnoresTouch"] as? Bool, true)
        XCTAssertEqual(sample["materialIgnoresTouch"] as? Bool, true)
        XCTAssertEqual(sample["materialAccessible"] as? Bool, false)
        assertOrder(app, first: leading ? heart : sleep, second: leading ? sleep : heart, grid: grid, layout: layout, rtl: rtl)
    }

    private static func verifyVoiceOver(_ app: XCUIApplication, heart: XCUIElement, sleep: XCUIElement, grid: XCUIElement, layout: Layout, rtl: Bool, testCase: XCTestCase) throws {
        guard #available(iOS 27.0, *) else { XCTFail("VoiceOver speech requires iOS 27"); return }
        let voice = VoiceOverTestSession()
        voice.registerRestoration(in: testCase)
        try voice.prepareForStandardInteraction()
        let scroll = UITestConditions.element(app, "navigation-route-scroll"), summary = UITestConditions.element(app, "overview-metric-summary-sleep")
        let navigation = try NavigationUITestConditions.navigationAction(app, "navigation-tab-overview")
        OverviewMetricScrollUITestConditions.revealCard(sleep, in: app, homeScroll: scroll, navigationOcclusion: navigation.toolbar)
        try voice.assertSpeech(from: summary, expected: "수면", forbiddenTerms: ["overview-widget-"], phase: "sleep-adjustable", testCase: testCase)
        // VoiceOver adjusts its focused element from anywhere on screen. A flick inside this 32 point heading is too short.
        app.windows.firstMatch.swipeDown()
        assertOrder(app, first: sleep, second: heart, grid: grid, layout: layout, rtl: rtl)
        XCTAssertEqual(summary.value as? String, "1 / 2")
        try voice.assertSpeech(from: summary, expected: "수면", forbiddenTerms: ["overview-widget-"], phase: "sleep-leading", testCase: testCase)
        app.windows.firstMatch.swipeUp()
        assertOrder(app, first: heart, second: sleep, grid: grid, layout: layout, rtl: rtl)
        XCTAssertEqual(summary.value as? String, "2 / 2")
        try voice.prepareForStandardInteraction()
    }

    private static func verifyEditor(_ app: XCUIApplication) throws {
        let scroll = UITestConditions.element(app, "navigation-route-scroll")
        UITestConditions.scrollToAndTap(UITestConditions.element(app, "overview-metrics-edit"), in: scroll)
        NavigationUITestConditions.route(app, markers: ["overview-metric-selection-screen"])
        let heart = UITestConditions.element(app, "overview-metric-reorder-heartRate"), sleep = UITestConditions.element(app, "overview-metric-reorder-sleep")
        let loaded = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in heart.exists && sleep.exists && heart.value as? String == "1 / 2" && sleep.value as? String == "2 / 2" }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [loaded], on: [heart, sleep]), .completed, "Editor must read the same stored order")
        UITestConditions.scrollToAndTap(UITestConditions.element(app, "overview-metric-selection-cancel"), in: UITestConditions.element(app, "navigation-route-scroll"))
        NavigationUITestConditions.route(app, markers: ["overview-overview-sections"])
    }

    static func observation(_ app: XCUIApplication) -> [String: Any]? {
        let node = UITestConditions.element(app, "navigation-test-observation")
        guard node.exists, let data = UITestConditions.text(node).data(using: .utf8),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let window = root["windowGeometry"] as? [String: Any] else { return nil }
        return window["overviewWidgetDrag"] as? [String: Any]
    }

    static func waitForObserver(_ app: XCUIApplication, cards: Int = 2) {
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let value = observation(app)
            return value?["status"] as? String == "available" && value?["holdCount"] as? Int == cards && value?["markerCount"] as? Int == 0
        }, object: nil)
        XCTAssertEqual(UITestConditions.wait(for: [ready], on: [UITestConditions.element(app, "navigation-test-observation")]), .completed, "Every actual UIKit hold recognizer must be observed before touching")
    }

    @discardableResult
    static func assertTerminal(_ app: XCUIApplication, started: Double, state: UIGestureRecognizer.State, choice: String = "heartRate", name: String, testCase: XCTestCase) throws -> [String: Any] {
        let finished = Date().timeIntervalSince1970 * 1000
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let value = observation(app)
            let events = (value?["events"] as? [[String: Any]] ?? []).filter { ($0["atMs"] as? Double ?? 0) >= started && $0["choice"] as? String == choice }
            return (value?["atMs"] as? Double ?? 0) >= finished && value?["activeCount"] as? Int == 0 && value?["markerCount"] as? Int == 0 &&
                events.contains { $0["state"] as? Int == UIGestureRecognizer.State.began.rawValue } && events.contains { $0["state"] as? Int == state.rawValue }
        }, object: nil)
        let result = UITestConditions.wait(for: [ready], on: [UITestConditions.element(app, "navigation-test-observation")])
        let raw = NavigationUITestConditions.observationSnapshot(app, testCase: testCase, attachmentName: name)
        XCTAssertEqual(result, .completed, "The real UIKit gesture must terminate and clear the visible marker")
        return try XCTUnwrap((raw?["windowGeometry"] as? [String: Any])?["overviewWidgetDrag"] as? [String: Any])
    }

    static func rect(_ sample: [String: Any], _ key: String) throws -> CGRect {
        let value = try XCTUnwrap(sample[key] as? [String: Double], key)
        return try CGRect(x: XCTUnwrap(value["x"]), y: XCTUnwrap(value["y"]), width: XCTUnwrap(value["width"]), height: XCTUnwrap(value["height"]))
    }

    static func capture(_ app: XCUIApplication, name: String, testCase: XCTestCase) {
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
    }
}
