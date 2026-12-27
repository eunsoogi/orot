import CoreGraphics

/// The original Back swipe from the physical window edge across the route that owns it.
enum CompactBackSwipe {
    /// In landscape the route starts inside the side safe area while its UIKit stack still fills the window, and that stack
    /// owns the edge gesture. The start must lie on the route or its stack, and the drag must cross the route itself.
    static func path(window: CGRect, stack: CGRect, route: CGRect) -> (start: CGPoint, end: CGPoint)? {
        let visible = route.intersection(window)
        guard FormScrollGeometry.valid(visible) else { return nil }
        let start = CGPoint(x: window.minX + min(8, window.width * 0.01), y: visible.midY)
        let end = CGPoint(x: min(visible.maxX - 4, window.minX + window.width * 0.91), y: visible.midY)
        guard visible.contains(start) || (FormScrollGeometry.valid(stack) && stack.contains(start)),
              end.x - max(start.x, visible.minX) >= 72 else { return nil }
        return (start, end)
    }
}
