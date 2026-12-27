import CoreGraphics

extension FormScrollGeometry {
    /// The floating assistant identity takes touches above the scroll content, but only within its own narrow frame.
    /// Move the usable top edge below it only for a target it really covers. A target beside or below the identity keeps
    /// the full viewport, and so does one too tall to fit underneath, because clipping would then only alternate its edges.
    static func scrollFrame(_ scroll: CGRect, below identity: CGRect, for target: CGRect, targetBelongsToIdentity: @autoclosure () -> Bool) -> CGRect {
        guard valid(scroll), valid(identity), valid(target),
              target.minX < identity.maxX, target.maxX > identity.minX,
              target.minY < identity.maxY, target.maxY > identity.minY,
              identity.maxY > scroll.minY, scroll.maxY - identity.maxY >= target.height,
              !targetBelongsToIdentity()
        else { return scroll }
        return CGRect(x: scroll.minX, y: identity.maxY, width: scroll.width, height: scroll.maxY - identity.maxY)
    }
}
