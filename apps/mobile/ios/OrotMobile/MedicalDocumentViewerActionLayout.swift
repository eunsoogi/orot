import UIKit

/// Content-free placement. The caller establishes a live window rail receipt;
/// these bounds only reserve the part of that rail which is actually usable.
struct MedicalDocumentViewerActionLayout: Equatable {
    enum Side: String { case left, right }

    static let spacing = NavigationRailActionPlacement.contextualSpacing
    static let bodyGap: CGFloat = 8

    let target: CGFloat
    let receipt: String
    let side: Side
    let lane: CGRect

    init?(receipt: String, side: Side, mounted: CGRect, bounds: CGRect, safe: CGRect,
          verticalSafe: CGRect, keyboard: CGRect?, target: CGFloat)
    {
        let axis = mounted.intersection(bounds)
        guard !receipt.isEmpty, target.isFinite, target >= FloatingTopActionGeometry.target, axis.width >= FloatingTopActionGeometry.target, axis.height > 0,
              side == .left ? axis.maxX <= bounds.midX : axis.minX >= bounds.midX
        else { return nil }
        let top = max(axis.minY, verticalSafe.minY)
        var bottom = min(axis.maxY, verticalSafe.maxY)
        if let keyboard, axis.intersects(keyboard) {
            bottom = min(bottom, keyboard.minY)
        }
        self.target = min(axis.width, target)
        self.receipt = receipt
        self.side = side
        lane = CGRect(x: axis.midX - self.target / 2, y: top, width: self.target, height: max(0, bottom - top))
        guard body(in: safe).width > 0 else { return nil }
    }

    func body(in safe: CGRect) -> CGRect {
        let left = side == .left ? max(safe.minX, lane.maxX + Self.bodyGap) : safe.minX
        let right = side == .right ? min(safe.maxX, lane.minX - Self.bodyGap) : safe.maxX
        return CGRect(x: left, y: safe.minY, width: max(0, right - left), height: safe.height)
    }

    func directFits(_ count: Int, captionHeight: CGFloat) -> Bool {
        let controls = NavigationRailActionPlacement.contiguousHeight(controlCount: count, controlHeight: target)
        let captionSpace = captionHeight > 0 ? Self.spacing + captionHeight : 0
        return controls + captionSpace <= lane.height
    }

    func slot(_ index: Int, height: CGFloat? = nil) -> CGRect {
        CGRect(x: lane.minX, y: lane.minY + CGFloat(index) * (target + Self.spacing),
               width: lane.width, height: height ?? target)
    }
}
