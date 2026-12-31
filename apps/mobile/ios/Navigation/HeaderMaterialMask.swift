import UIKit

/// A passive alpha mask feathers only the material, never the sibling title.
final class HeaderMaterialMask: UIView {
    override class var layerClass: AnyClass {
        CAGradientLayer.self
    }

    /// The stops run from the covered edge to the clear one: down for a title, up for bottom text.
    func setTaper(start: CGFloat, end: CGFloat, solid: Bool, upward: Bool = false) {
        guard let gradient = layer as? CAGradientLayer else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradient.startPoint = CGPoint(x: 0.5, y: upward ? 1 : 0)
        gradient.endPoint = CGPoint(x: 0.5, y: upward ? 0 : 1)
        // The host oracle composites the same stops (TitleBlurRecipe).
        gradient.colors = TitleBlurRecipe.taperAlphas(solid: solid).map { UIColor.black.withAlphaComponent($0).cgColor }
        gradient.locations = TitleBlurRecipe.taperLocations(start: Double(start), end: Double(end), solid: solid)
            .map { NSNumber(value: $0) }
        CATransaction.commit()
    }
}
