import XCTest

/// Reads the real frames of the page actions from one accessibility snapshot, so a sample never
/// mixes two states of the page. The snapshot is what XCTest sees, not what VoiceOver speaks.
@MainActor
final class PageActionPlaces {
    struct Control {
        let id: String
        let frame: CGRect
        let enabled: Bool
    }

    struct Sample {
        let window: CGRect
        /// Accessibility tree order.
        let controls: [Control]

        func frame(_ id: String) -> CGRect? {
            controls.first { $0.id == id }?.frame
        }

        func enabled(_ id: String) -> Bool {
            controls.first { $0.id == id }?.enabled == true
        }

        var landscape: Bool {
            window.width > window.height
        }
    }

    static let more = "navigation-page-action-overflow"
    /// Controls beside the page actions. They must stay clear of them, but have their own order.
    private static let neighbors = ["navigation-back", "navigation-tab-settings", "diet-undo"]

    let app: XCUIApplication
    let actions: [String]
    let delete: String
    /// Width of the centered lane that must hold every page action, or nil for the whole window.
    let lane: CGFloat?
    private(set) var samples: [(name: String, sample: Sample)] = []

    init(_ app: XCUIApplication, actions: [String], delete: String, lane: CGFloat? = nil) {
        self.app = app
        self.actions = actions
        self.delete = delete
        self.lane = lane
    }

    /// Waits until the page shows the expected state in two equal reads, then checks the layout.
    @discardableResult
    func sample(_ name: String, landscape: Bool = false, until ready: (Sample) -> Bool) throws -> Sample {
        let deadline = Date(timeIntervalSinceNow: 20)
        var previous: Sample?
        var window = CGRect.null
        while Date() < deadline {
            let current = try read()
            window = current.window
            if current.landscape == landscape, current.frame(delete) != nil, ready(current) {
                if let previous, Self.same(previous, current) {
                    samples.append((name, current))
                    check(current, name: name)
                    return current
                }
                previous = current
            } else {
                previous = nil
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
        }
        XCTFail("The page actions did not settle in \(name), window \(window.size), landscape wanted: \(landscape). \(app.debugDescription)")
        throw NSError(domain: "PageActionPlaces", code: 1)
    }

    /// Delete has one place in one layout, and More is never where Delete is in another state.
    func assertSteadyDelete(testCase: XCTestCase) {
        attach(to: testCase)
        for landscape in [false, true] {
            let group = samples.filter { $0.sample.landscape == landscape }
            let places = group.compactMap { $0.sample.frame(delete) }
            guard let first = places.first else { continue }
            for (name, sample) in group {
                XCTAssertTrue(Self.same(sample.frame(delete) ?? .null, first), "Delete moved in \(name)")
                guard let more = sample.frame(Self.more) else { continue }
                XCTAssertFalse(places.contains { $0.intersects(more) }, "More took the place of Delete in \(name)")
            }
        }
    }

    private func check(_ sample: Sample, name: String) {
        let shown = sample.controls.filter { $0.id != "diet-undo" }
        let bounds = lane.map { CGRect(x: sample.window.midX - $0 / 2, y: sample.window.minY, width: $0, height: sample.window.height) } ?? sample.window
        for (index, control) in sample.controls.enumerated() {
            XCTAssertTrue(bounds.insetBy(dx: -0.5, dy: -0.5).contains(control.frame), "\(control.id) is clipped in \(name): \(control.frame)")
            for other in sample.controls.dropFirst(index + 1) {
                XCTAssertFalse(control.frame.insetBy(dx: 0.5, dy: 0.5).intersects(other.frame), "\(control.id) overlaps \(other.id) in \(name)")
            }
        }
        let tree = shown.filter { !Self.neighbors.contains($0.id) }
        for control in tree {
            XCTAssertGreaterThanOrEqual(min(control.frame.width, control.frame.height), 44, "\(control.id) is too small in \(name)")
        }
        // A row reads from its leading edge and a rail from its top.
        let row = tree.allSatisfy { abs($0.frame.midY - tree[0].frame.midY) <= 1 }
        let visible = tree.sorted { row ? $0.frame.minX < $1.frame.minX : $0.frame.minY < $1.frame.minY }.map(\.id)
        XCTAssertEqual(tree.map(\.id), visible, "The accessibility tree differs from the visible order in \(name)")
        let expected = (actions + [Self.more, delete]).filter { visible.contains($0) }
        XCTAssertEqual(visible.filter { expected.contains($0) }, expected, "Unexpected visible order in \(name)")
        if sample.enabled(delete) {
            XCTAssertTrue(app.buttons[delete].isHittable, "Delete is covered in \(name)")
        }
    }

    private func read() throws -> Sample {
        let root = try app.snapshot()
        let known = Set(actions + [delete, Self.more, "diet-undo-action"] + Self.neighbors)
        var controls: [Control] = []
        // On an open Duo in landscape the application element keeps the portrait size, so use the window.
        var window: CGRect?
        func visit(_ node: XCUIElementSnapshot, in owner: CGRect?) {
            let owner = node.elementType == .window ? node.frame : owner
            if node.elementType == .button, known.contains(node.identifier), !controls.contains(where: { $0.id == node.identifier }) {
                controls.append(Control(id: node.identifier, frame: node.frame, enabled: node.isEnabled))
                window = window ?? owner
            }
            node.children.forEach { visit($0, in: owner) }
        }
        visit(root, in: nil)
        return Sample(window: window ?? root.frame, controls: controls)
    }

    private static func same(_ left: Sample, _ right: Sample) -> Bool {
        left.window == right.window && left.controls.map(\.id) == right.controls.map(\.id) &&
            zip(left.controls, right.controls).allSatisfy { same($0.frame, $1.frame) && $0.enabled == $1.enabled }
    }

    private static func same(_ left: CGRect, _ right: CGRect) -> Bool {
        abs(left.minX - right.minX) <= 0.5 && abs(left.minY - right.minY) <= 0.5 &&
            abs(left.width - right.width) <= 0.5 && abs(left.height - right.height) <= 0.5
    }

    /// Keeps every measured frame, also when an assertion fails later.
    private func attach(to testCase: XCTestCase) {
        let payload = samples.map { name, sample in
            [
                "state": name, "window": ViewportObservation.rect(sample.window),
                "controls": sample.controls.map { ["id": $0.id, "enabled": $0.enabled, "frame": ViewportObservation.rect($0.frame)] as [String: Any] },
            ] as [String: Any]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys]) else { return }
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "page-action-places"
        attachment.lifetime = .keepAlways
        testCase.add(attachment)
    }
}

/// Rotates the app window on an open iPhone Duo and proves each layout by the window UIKit has.
/// A new Simulator starts closed. iOS 27.1 supports neither reading nor setting the hinge from
/// a test, so the Duo must be open before the test, for example with Open in Device Hub.
@MainActor
final class OpenDuoWindow {
    /// The outer display is 466 points wide and the inner display is 669 points wide.
    static let innerShortSide: CGFloat = 650

    private let app: XCUIApplication
    private let session = UUID().uuidString
    private var state = "no window was measured"

    var arguments: [String] {
        ["-OROT_TEST_ROTATION_GEOMETRY_SESSION", session]
    }

    init(_ app: XCUIApplication) {
        self.app = app
    }

    /// The app rotates once after each launch: landscape first, then portrait.
    func show(landscape: Bool) throws {
        XCTAssertTrue(app.buttons["page-action-places-control"].waitForExistence(timeout: 30), app.debugDescription)
        // The Duo has to be open already, in either orientation.
        try requireWindow(landscape: nil)
        for mode in ["start", landscape ? "request" : "portrait"] {
            _ = try press("rotation-transition-request") { $0["mode"] as? String == mode && $0["status"] as? String == "sampled" }
        }
        try requireWindow(landscape: landscape)
        let receipt = try press("rotation-transition-request") { $0["mode"] as? String == "read" }
        XCTAssertEqual((receipt["error"] as? [String: Any])?.count, 0, "UIKit refused to rotate the window: \(receipt)")
    }

    func assertInnerWindows(_ places: PageActionPlaces) {
        for (name, sample) in places.samples {
            XCTAssertTrue(Self.isInner(sample.window.size), "The Duo was not open in \(name): \(sample.window.size)")
        }
        XCTAssertEqual(Set(places.samples.map(\.sample.landscape)), [false, true], "Both layouts need a measured window")
    }

    /// UIKit and the accessibility tree must agree on the window, so the frames are of this layout.
    private func requireWindow(landscape: Bool?) throws {
        let deadline = Date(timeIntervalSinceNow: 20)
        repeat {
            let receipt = try press("rotation-geometry-request") { $0["windowGeometry"] is [String: Any] }
            let bounds = (receipt["windowGeometry"] as? [String: Any])?["windowBounds"] as? [String: Double] ?? [:]
            let window = CGSize(width: bounds["width"] ?? 0, height: bounds["height"] ?? 0)
            let tree = app.windows.containing(.any, identifier: "rotation-geometry-request").firstMatch.frame.size
            state = "UIKit window \(window), accessibility window \(tree)"
            if Self.isInner(window), tree == window, landscape.map({ (window.width > window.height) == $0 }) ?? true {
                return
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
        } while Date() < deadline
        let wanted = landscape.map { $0 ? "landscape " : "portrait " } ?? ""
        try fail("Wanted an open Duo with a \(wanted)window of at least \(Self.innerShortSide) points on the short side")
    }

    /// Each press gives one new receipt from the window of the app.
    private func press(_ id: String, until ready: ([String: Any]) -> Bool) throws -> [String: Any] {
        let control = app.staticTexts[id]
        guard control.waitForExistence(timeout: 10) else { try fail("No \(id)") }
        let before = control.label
        control.tap()
        let deadline = Date(timeIntervalSinceNow: 10)
        while Date() < deadline {
            let label = control.label
            if label != before, let receipt = try? JSONSerialization.jsonObject(with: Data(label.utf8)) as? [String: Any], ready(receipt) {
                return receipt
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
        }
        try fail("No new receipt from \(id), last \(control.label)")
    }

    private func fail(_ reason: String) throws -> Never {
        XCTFail("\(reason). Last measurement: \(state). \(app.debugDescription)")
        throw NSError(domain: "OpenDuoWindow", code: 1)
    }

    private static func isInner(_ window: CGSize) -> Bool {
        min(window.width, window.height) >= innerShortSide
    }
}
