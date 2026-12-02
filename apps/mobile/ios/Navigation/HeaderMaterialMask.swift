import UIKit

/// A passive alpha mask feathers only the material, never the sibling title.
final class HeaderMaterialMask: UIView {
    override class var layerClass: AnyClass {
        CAGradientLayer.self
    }

    func setTaper(start: CGFloat, end: CGFloat, solid: Bool) {
        guard let gradient = layer as? CAGradientLayer else { return }
        let fade = end - start
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradient.startPoint = CGPoint(x: 0.5, y: 0)
        gradient.endPoint = CGPoint(x: 0.5, y: 1)
        let alphas: [CGFloat] = solid ? [1, 1, 1, 0.85, 0.45, 0, 0] : [1, 1, 0.88, 0.67, 0.34, 0.0]
        let points: [CGFloat] = solid ? [0, 0.4, 0.6, 0.83, 1] : [0, 0.18, 0.4, 0.72, 1]
        gradient.colors = alphas.map { UIColor.black.withAlphaComponent($0).cgColor }
        gradient.locations = ([0] + points.map { start + fade * $0 } + (solid ? [1] : [])).map { NSNumber(value: Double($0)) }
        CATransaction.commit()
    }
}
