import UIKit

extension UIVisualEffectView {
    /// Leaves only the backdrop blur of a system blur effect. UIKit draws a system
    /// material as a blurring backdrop layer with its own fill, plus tint, blend and
    /// highlight layers beside it; those lift an empty black canvas to gray. Only
    /// blur filters stay on the backdrop, its fill is cleared, and every layer
    /// without a blur beneath it is hidden, so the material spreads content without
    /// adding color or brightness. UIKit rebuilds these layers when the effect or
    /// appearance changes, so call this again then. Returns false when no blurring
    /// backdrop exists; the caller must then use a supported fallback.
    @discardableResult
    func keepOnlyBackdropBlur() -> Bool {
        var found = false
        for view in subviews where view !== contentView {
            found = Self.keepBlur(in: view.layer) || found
        }
        return found
    }

    private static func keepBlur(in layer: CALayer) -> Bool {
        let filters = layer.filters ?? []
        let names = filters.map(backdropFilterName)
        let kept = zip(filters, names).filter { TitleBlurRecipe.keepsBackdropFilter(named: $0.1) }.map(\.0)
        if kept.count != filters.count {
            layer.filters = kept.isEmpty ? nil : kept
        }
        let blurs = names.contains { TitleBlurRecipe.isBlurFilter(named: $0) }
        var below = false
        for sublayer in layer.sublayers ?? [] {
            below = keepBlur(in: sublayer) || below
        }
        let holdsBlur = blurs || below
        // Neither a fill nor a blend survives on the blur path; anything else draws only color.
        layer.backgroundColor = nil
        layer.isHidden = !holdsBlur
        return holdsBlur
    }

    private static func backdropFilterName(_ filter: Any) -> String? {
        let object = filter as AnyObject
        guard object.responds(to: NSSelectorFromString("name")) else { return nil }
        return object.value(forKey: "name") as? String
    }
}
