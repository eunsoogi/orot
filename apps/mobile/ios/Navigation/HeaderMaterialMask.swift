import UIKit

/// A passive alpha mask feathers only the material, never the sibling title.
final class HeaderMaterialMask: UIView {
    override class var layerClass: AnyClass {
        CAGradientLayer.self
    }

    func setTaper(start: CGFloat, end: CGFloat, solid: Bool) {
        guard let gradient = layer as? CAGradientLayer else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradient.startPoint = CGPoint(x: 0.5, y: 0)
        gradient.endPoint = CGPoint(x: 0.5, y: 1)
        // The host oracle composites the same stops (TitleBlurRecipe).
        gradient.colors = TitleBlurRecipe.taperAlphas(solid: solid).map { UIColor.black.withAlphaComponent($0).cgColor }
        gradient.locations = TitleBlurRecipe.taperLocations(start: Double(start), end: Double(end), solid: solid)
            .map { NSNumber(value: $0) }
        CATransaction.commit()
    }
}
