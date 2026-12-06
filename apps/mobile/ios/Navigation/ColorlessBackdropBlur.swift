import UIKit

extension UIVisualEffectView {
    /// Leaves only the backdrop blur of a system blur effect. UIKit draws a system
    /// material as a blurring backdrop plus tint, saturation and luminance layers,
    /// and those extra layers lift an empty black canvas to gray. Views without a
    /// blur filter are hidden and only blur filters stay on the backdrop, so the
    /// material spreads content without adding color or brightness. UIKit rebuilds
    /// these layers when the effect or appearance changes, so call this again then.
    /// An unrecognized structure fails toward no veil: every non-blur layer is hidden.
    func keepOnlyBackdropBlur() {
        for view in subviews where view !== contentView {
            let filters = view.layer.filters ?? []
            let blur = filters.filter { TitleBlurRecipe.keepsBackdropFilter(named: Self.backdropFilterName($0)) }
            view.isHidden = blur.isEmpty
            if !blur.isEmpty, blur.count != filters.count {
                view.layer.filters = blur
            }
        }
    }

    private static func backdropFilterName(_ filter: Any) -> String? {
        let object = filter as AnyObject
        guard object.responds(to: NSSelectorFromString("name")) else { return nil }
        return object.value(forKey: "name") as? String
    }
}
