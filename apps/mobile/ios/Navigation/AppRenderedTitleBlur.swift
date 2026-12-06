import Accelerate
import UIKit

/// The supported fallback when UIKit's material layers are not recognized. It
/// renders the content behind it with public Core Animation and Accelerate APIs,
/// blurs it and pulls it toward the canvas by the same recipe, so content still
/// reads blurred and an empty canvas keeps its exact color.
final class AppRenderedTitleBlurView: UIView {
    var canvasColor: UIColor = .clear
    /// Hidden while sampling so the title and its material never blur themselves.
    weak var excludedView: UIView?
    private var link: CADisplayLink?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        layer.contentsGravity = .resize
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("Created by ComposerGlassSurfaceView")
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        link?.invalidate()
        link = nil
        guard window != nil else { return }
        let link = CADisplayLink(target: WeakRefresh(self), selector: #selector(WeakRefresh.tick))
        link.preferredFramesPerSecond = TitleBlurRecipe.fallbackFramesPerSecond
        link.add(to: .main, forMode: .common)
        self.link = link
        refresh()
    }

    deinit { link?.invalidate() }

    /// Samples `source` (the window in the app) under this view's frame.
    func refresh(source: UIView? = nil) {
        guard let source = source ?? window, !bounds.isEmpty else { return }
        let region = convert(bounds, to: source)
        let scale = CGFloat(TitleBlurRecipe.fallbackSampleScale)
        let size = CGSize(width: max(1, ceil(region.width * scale)), height: max(1, ceil(region.height * scale)))
        let canvas = canvasColor.resolvedColor(with: traitCollection)
        let format = UIGraphicsImageRendererFormat(for: UITraitCollection(displayScale: 1))
        format.opaque = true
        format.preferredRange = .standard
        let excluded = excludedView ?? self
        let wasHidden = excluded.isHidden
        excluded.isHidden = true
        let sample = UIGraphicsImageRenderer(size: size, format: format).image { context in
            canvas.withAlphaComponent(1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            context.cgContext.scaleBy(x: scale, y: scale)
            context.cgContext.translateBy(x: -region.minX, y: -region.minY)
            source.layer.render(in: context.cgContext)
        }
        excluded.isHidden = wasHidden
        layer.contents = Self.blurred(sample.cgImage, sigma: TitleBlurRecipe.fallbackBlurRadius * Double(scale), canvas: canvas)
    }

    /// Blurs a sampled image (three box passes approximate a Gaussian of `sigma`
    /// pixels, edges extended) and lays the canvas over it at the recipe's pull.
    /// Pixel values stay in the sampled sRGB encoding, so a canvas maps to itself.
    static func blurred(_ image: CGImage?, sigma: Double, canvas: UIColor) -> CGImage? {
        guard let image, let space = CGColorSpace(name: CGColorSpace.sRGB),
              let format = vImage_CGImageFormat(bitsPerComponent: 8, bitsPerPixel: 32, colorSpace: space,
                                                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue)),
              let source = try? vImage_Buffer(cgImage: image, format: format),
              let scratch = try? vImage_Buffer(width: Int(source.width), height: Int(source.height), bitsPerPixel: 32)
        else { return nil }
        defer {
            source.free()
            scratch.free()
        }
        let box = UInt32(max(1, Int((4 * sigma * sigma + 1).squareRoot().rounded()) | 1))
        for pass in 0 ..< 3 {
            var from = pass.isMultiple(of: 2) ? source : scratch
            var to = pass.isMultiple(of: 2) ? scratch : source
            guard vImageBoxConvolve_ARGB8888(&from, &to, nil, 0, 0, box, box, nil,
                                             vImage_Flags(kvImageEdgeExtend)) == kvImageNoError
            else { return nil }
        }
        var (red, green, blue, alpha): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        canvas.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        let target = [0, red, green, blue].map { Double($0) * 255 }
        let pull = TitleBlurRecipe.canvasPull
        // Three passes leave the result in `scratch`.
        let pixels = scratch.data.assumingMemoryBound(to: UInt8.self)
        for row in 0 ..< Int(scratch.height) {
            let line = pixels + row * scratch.rowBytes
            for index in 0 ..< Int(scratch.width) * 4 where index % 4 != 0 {
                let value = Double(line[index])
                line[index] = UInt8((value + (target[index % 4] - value) * pull).rounded())
            }
        }
        return try? scratch.createCGImage(format: format)
    }
}

/// The display link retains its target; this keeps the view free to deallocate.
private final class WeakRefresh: NSObject {
    weak var view: AppRenderedTitleBlurView?
    init(_ view: AppRenderedTitleBlurView) {
        self.view = view
    }

    @objc func tick() {
        view?.refresh()
    }
}
