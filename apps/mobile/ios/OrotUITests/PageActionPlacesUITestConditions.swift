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
        func visit(_ node: XCUIElementSnapshot) {
            if node.elementType == .button, known.contains(node.identifier), !controls.contains(where: { $0.id == node.identifier }) {
                controls.append(Control(id: node.identifier, frame: node.frame, enabled: node.isEnabled))
            }
            node.children.forEach(visit)
        }
        visit(root)
        return Sample(window: root.frame, controls: controls)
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

/// Opens an iPhone Duo and proves each layout by the window that the app really has.
/// A new Simulator starts closed, and its outer display keeps a portrait window.
@MainActor
enum OpenDuoUITestConditions {
    /// The outer display is 466 points wide and the inner display is 669 points wide.
    static let innerShortSide: CGFloat = 650

    /// Call before launch. The hinge and the orientation go back after the test.
    static func open(testCase: XCTestCase) {
        testCase.addTeardownBlock { @MainActor in XCUIDevice.shared.orientation = .portrait }
        XCUIDevice.shared.orientation = .portrait
        // XCUIHinge is new in Xcode 27.3, the first release with this compiler.
        #if compiler(>=6.4.4)
            guard let hinge = XCUIDevice.shared.hinge else { return }
            let original = hinge.angle
            testCase.addTeardownBlock { @MainActor in XCUIDevice.shared.hinge?.angle = original }
            hinge.angle = .pi
        #endif
    }

    static func rotate(_ app: XCUIApplication, landscape: Bool) throws {
        XCUIDevice.shared.orientation = landscape ? .landscapeLeft : .portrait
        try requireWindow(app, landscape: landscape)
    }

    /// Never accepts the hinge angle or the requested orientation in place of the window.
    static func requireWindow(_ app: XCUIApplication, landscape: Bool) throws {
        let deadline = Date(timeIntervalSinceNow: 20)
        var window = CGSize.zero
        repeat {
            window = app.frame.size
            if isInner(window), (window.width > window.height) == landscape {
                return
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
        } while Date() < deadline
        let wanted = landscape ? "landscape" : "portrait"
        let cause = isInner(window) ? "The Duo is open but its window did not rotate" : "The Duo is not open"
        XCTFail("\(cause). Wanted a \(wanted) window with a short side of at least \(innerShortSide), got \(window). " +
            "Requested orientation \(XCUIDevice.shared.orientation.rawValue), hinge: \(hingeState)")
        throw NSError(domain: "OpenDuo", code: 1)
    }

    static func assertInnerWindows(_ places: PageActionPlaces) {
        for (name, sample) in places.samples {
            XCTAssertTrue(isInner(sample.window.size), "The Duo was not open in \(name): \(sample.window.size)")
        }
        XCTAssertEqual(Set(places.samples.map(\.sample.landscape)), [false, true], "Both layouts need a measured window")
    }

    private static func isInner(_ window: CGSize) -> Bool {
        min(window.width, window.height) >= innerShortSide
    }

    private static var hingeState: String {
        #if compiler(>=6.4.4)
            XCUIDevice.shared.hinge.map { "\($0.angle) radians" } ?? "this device has no hinge"
        #else
            "this Xcode cannot open it, use Xcode 27.3 or later or an open Duo"
        #endif
    }
}
