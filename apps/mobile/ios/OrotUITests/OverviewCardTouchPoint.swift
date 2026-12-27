import XCTest

/// Choose where a finger holds the body of a Home card, and the reading beside it that native hit testing must reach.
@MainActor
enum OverviewCardTouchPoint {
    /// Everything that floats above the Home list and would take a touch from the card below it.
    static let overlayIdentifiers = [
        "conversation-floating-composer-overlay", "assistant-floating-identity", "navigation-action-bar-overlay",
    ]

    /// Read the card, its texts and the overlays from one observation. No result means that the body cannot be touched.
    static func resolve(
        card identifier: String, in viewport: CGRect, of tree: any XCUIElementSnapshot,
    ) -> (point: CGPoint, reading: any XCUIElementSnapshot)? {
        guard let (tile, card) = tileAndCard(identifier, in: tree), let point = bodyPoint(of: card.frame, in: viewport) else { return nil }
        let overlays = descendants(of: tree)
            .filter { overlayIdentifiers.contains($0.identifier) && FormScrollGeometry.valid($0.frame) }.map(\.frame)
        guard !overlays.contains(where: { $0.contains(point) }) else { return nil }
        // React Native flattens a card, so its texts are siblings. Search its tile only, or an overlay's own text could pass.
        let readings = descendants(of: tile).filter { node in
            let centre = CGPoint(x: node.frame.midX, y: node.frame.midY)
            return node.identifier != identifier && !node.label.isEmpty && FormScrollGeometry.valid(node.frame) &&
                card.frame.insetBy(dx: -1, dy: -1).contains(node.frame) && viewport.contains(centre) &&
                !overlays.contains { $0.contains(centre) }
        }
        return readings.min { distance(from: point, to: $0.frame) < distance(from: point, to: $1.frame) }.map { (point, $0) }
    }

    /// The off-centre hold of the whole-widget drag, inside the same margins from the edges of the visible list.
    static func bodyPoint(of card: CGRect, in viewport: CGRect) -> CGPoint? {
        guard FormScrollGeometry.valid(card), FormScrollGeometry.valid(viewport), viewport.width > 32, viewport.height > 34 else { return nil }
        let visible = card.intersection(CGRect(
            x: viewport.minX + 16, y: viewport.minY + 20, width: viewport.width - 32, height: viewport.height - 34,
        ))
        guard FormScrollGeometry.valid(visible) else { return nil }
        return CGPoint(x: visible.minX + visible.width * 0.18, y: visible.minY + visible.height * 0.68)
    }

    private static func tileAndCard(
        _ identifier: String, in node: any XCUIElementSnapshot,
    ) -> (tile: any XCUIElementSnapshot, card: any XCUIElementSnapshot)? {
        if let card = node.children.first(where: { $0.identifier == identifier }) {
            return (node, card)
        }
        // A lazy `compactMap` runs its closure twice for the first match, which doubles the work at every level.
        for child in node.children {
            if let found = tileAndCard(identifier, in: child) {
                return found
            }
        }
        return nil
    }

    private static func descendants(of node: any XCUIElementSnapshot) -> [any XCUIElementSnapshot] {
        node.children.flatMap { [$0] + descendants(of: $0) }
    }

    private static func distance(from point: CGPoint, to frame: CGRect) -> CGFloat {
        let dx = max(frame.minX - point.x, 0, point.x - frame.maxX)
        let dy = max(frame.minY - point.y, 0, point.y - frame.maxY)
        return dx * dx + dy * dy
    }
}
