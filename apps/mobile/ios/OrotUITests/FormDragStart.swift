import XCTest

/// Choose where a measured vertical drag starts. A control that floats above the list consumes the drag, so the list never moves.
@MainActor
enum FormDragStart {
    private static let floatingIdentifiers = ["assistant-floating-identity"]
    private static let controlTypes: [XCUIElement.ElementType] = [
        .button, .link, .textField, .secureTextField, .searchField, .textView, .switch, .toggle, .checkBox,
        .slider, .stepper, .segmentedControl, .picker, .pickerWheel, .datePicker,
    ]

    /// Keep a drag that starts beside every control. Otherwise move it sideways on the same row, which keeps its travel.
    static func clear(
        _ drag: (start: CGVector, end: CGVector)?, in geometry: FormScrollGeometry, of tree: (any XCUIElementSnapshot)?, outside editor: CGRect? = nil,
    ) -> (start: CGVector, end: CGVector)? {
        guard let drag, let tree else { return nil }
        let origin = geometry.application.origin
        let start = CGPoint(x: drag.start.dx + origin.x, y: drag.start.dy + origin.y)
        guard let x = horizontalPosition(for: start, in: geometry.viewport, of: tree, outside: editor) else { return nil }
        return (CGVector(dx: x - origin.x, dy: drag.start.dy), CGVector(dx: x - origin.x, dy: drag.end.dy))
    }

    /// The nearest free position on the row of `start`. Prefer blank space, then a gap between controls. Rows that fill
    /// the list still pass a drag on to it, but a floating control and the caller's editor never do.
    static func horizontalPosition(for start: CGPoint, in viewport: CGRect, of tree: any XCUIElementSnapshot, outside editor: CGRect? = nil) -> CGFloat? {
        let nodes = descendants(of: tree).filter { FormScrollGeometry.valid($0.frame) }
        let blocking = nodes.filter { floatingIdentifiers.contains($0.identifier) }.map(\.frame) + [editor].compactMap(\.self)
        let controls = blocking + nodes.filter(isControl).map(\.frame)
        guard controls.contains(where: { $0.contains(start) }) else { return start.x }
        let content = controls + nodes.map(\.frame).filter { $0.width < viewport.width - 1 }
        return [content, controls, blocking].lazy.compactMap { nearestFreePosition(to: start, in: viewport, outside: $0) }.first
    }

    private static func descendants(of element: any XCUIElementSnapshot) -> [any XCUIElementSnapshot] {
        element.children.flatMap { [$0] + descendants(of: $0) }
    }

    /// React Native reports a checkbox or a reorder grip as a plain element, so also count an identified touch target by its size.
    private static func isControl(_ element: any XCUIElementSnapshot) -> Bool {
        if controlTypes.contains(element.elementType) {
            return true
        }
        let touchTarget: ClosedRange<CGFloat> = 43.9 ... 64
        return !element.identifier.isEmpty && touchTarget.contains(element.frame.width) && touchTarget.contains(element.frame.height)
    }

    private static func nearestFreePosition(to start: CGPoint, in viewport: CGRect, outside obstacles: [CGRect]) -> CGFloat? {
        let row = obstacles.filter { $0.minY <= start.y && $0.maxY >= start.y }.sorted { $0.minX < $1.minX }
        guard row.contains(where: { $0.minX <= start.x && $0.maxX >= start.x }) else { return start.x }
        var lanes: [ClosedRange<CGFloat>] = []
        var left = viewport.minX
        for obstacle in row {
            if obstacle.minX > left {
                lanes.append(left ... min(obstacle.minX, viewport.maxX))
            }
            left = max(left, obstacle.maxX)
            guard left < viewport.maxX else { break }
        }
        if left < viewport.maxX {
            lanes.append(left ... viewport.maxX)
        }
        // Stay off both edges of a lane; a narrower gap cannot hold a finger beside its controls.
        let positions = lanes.filter { $0.upperBound - $0.lowerBound >= 12 }.map { lane in
            let inset = min(8, (lane.upperBound - lane.lowerBound) / 2)
            return min(max(start.x, lane.lowerBound + inset), lane.upperBound - inset)
        }
        return positions.min { abs($0 - start.x) < abs($1 - start.x) }
    }
}
