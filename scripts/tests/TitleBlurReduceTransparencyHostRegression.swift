import UIKit

@MainActor
extension TitleBlurMaterialHostRegression {
    /// Both Reduce Transparency paths, each asserted explicitly whatever the host
    /// reports: on, an opaque canvas fill with the solid taper and no material or
    /// fallback; off, the blur effect with the feathered taper, drawing colorless.
    static func checkReduceTransparencyPaths() {
        for (name, canvas) in [("dark", dark), ("light", light)] {
            let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 178))
            let surface = ComposerGlassSurfaceView()
            surface.taperedMaterialHeight = 118
            surface.solidTaperBottomInset = 40
            surface.canvasColor = canvas
            _ = fabricHost(surface, in: root, ink: .clear)
            func stops() -> Int? {
                ((surface.mask?.layer as? CAGradientLayer)?.colors)?.count
            }
            surface.updateMaterial(reduceTransparencyEnabled: true)
            root.layoutIfNeeded()
            precondition(surface.effect == nil && surface.backgroundColor == canvas, "\(name) RT on: opaque canvas only")
            precondition(fallback(surface) == nil && surface.contentView.backgroundColor == .clear, "\(name) RT on: no fallback")
            precondition(stops() == TitleBlurRecipe.taperAlphas(solid: true).count, "\(name) RT on: solid taper")
            surface.updateMaterial(reduceTransparencyEnabled: false)
            root.layoutIfNeeded()
            precondition(surface.effect is UIBlurEffect && surface.backgroundColor == .clear, "\(name) RT off: blur effect")
            precondition(stops() == TitleBlurRecipe.taperAlphas(solid: false).count, "\(name) RT off: feathered taper")
            let path = fallback(surface) == nil ? "system" : "fallback"
            if path == "fallback" {
                precondition(drawing(surface).isEmpty && worstDelta(pixels(fallback(surface)!), from: canvas) <= 1,
                             "\(name) RT off: colorless fallback")
            } else {
                precondition(surface.contentView.backgroundColor == canvas.withAlphaComponent(TitleBlurRecipe.canvasPull),
                             "\(name) RT off: system blur pulls toward the canvas")
            }
            print("reduce transparency \(name): on=opaque canvas, off=\(path) blur")
        }
    }
}
