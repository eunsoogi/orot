import React
import UIKit

/// What the shared rule reads from the window: the text size that React Native uses
/// for its titles, and the regions in which a button cannot be seen or pressed.
@MainActor
extension FloatingTopActionGeometry {
    static func line(in view: UIView) -> CGFloat {
        line(fontScale: RCTFontSizeMultiplier(), displayScale: max(1, view.traitCollection.displayScale))
    }

    static func obstacles(in view: UIView) -> [CGRect] {
        guard #available(iOS 27.1, *), view.window != nil else { return [] }
        return (view.reservedRegions(kind: .division, options: []) + view.reservedRegions(kind: .occlusion, options: []))
            .filter(\.isActive).map(\.frame)
    }
}
