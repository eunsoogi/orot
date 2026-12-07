import Accelerate
import UIKit

/// The supported fallback when UIKit's material layers are not recognized. It
/// renders the content behind it with public Core Animation and Accelerate APIs,
/// blurs it and pulls it toward the canvas by the same recipe, so content still
/// reads blurred and an empty canvas keeps its exact color.
final class AppRenderedTitleBlurView: UIView {
    var canvasColor: UIColor = .clear {
        didSet { refresh(force: true) }
    }

    /// The title host, hidden while sampling so the title and its material never
    /// blur themselves. A fixed view wins; otherwise the resolver runs at every
    /// sample, because React attaches the host after the material is created.
    weak var excludedView: UIView?
    var resolveExcludedView: (() -> UIView?)?
    /// The current resampling rate: full while content moves, idle once it rests.
    private(set) var framesPerSecond = TitleBlurRecipe.fallbackFramesPerSecond {
        didSet { link?.preferredFramesPerSecond = framesPerSecond }
    }

    private var link: CADisplayLink?
    private var lastSample: Data?
    private var unchangedSamples = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        layer.contentsGravity = .resize
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: AppRenderedTitleBlurView, _) in
                view.refresh(force: true)
            }
        }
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
        link.preferredFramesPerSecond = framesPerSecond
        link.add(to: .main, forMode: .common)
        self.link = link
        refresh(force: true)
    }

    /// A new size or position shows new content at once, not on the next tick.
    override func layoutSubviews() {
        super.layoutSubviews()
        refresh(force: true)
    }

    @available(iOS, introduced: 8.0, deprecated: 17.0)
    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if #unavailable(iOS 17.0), traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) {
            refresh(force: true)
        }
    }

    deinit { link?.invalidate() }

    /// Samples `source` (the window, else the topmost ancestor) under this view.
    /// An unchanged sample keeps the last blur and, once content rests, lowers the
    /// rate; `force` redraws for a new size, canvas or appearance.
    func refresh(source: UIView? = nil, force: Bool = false) {
        guard let source = source ?? window ?? topmostAncestor, !bounds.isEmpty else { return }
        let region = convert(bounds, to: source)
        let scale = CGFloat(TitleBlurRecipe.fallbackSampleScale)
        let size = CGSize(width: max(1, ceil(region.width * scale)), height: max(1, ceil(region.height * scale)))
        let canvas = canvasColor.resolvedColor(with: traitCollection)
        let format = UIGraphicsImageRendererFormat(for: UITraitCollection(displayScale: 1))
        format.opaque = true
        format.preferredRange = .standard
        // Only what is drawn before the title host is behind it.
        let foreground = Self.foreground(of: excludedView ?? resolveExcludedView?() ?? self, in: source)
        foreground.forEach { $0.isHidden = true }
        let sample = UIGraphicsImageRenderer(size: size, format: format).image { context in
            canvas.withAlphaComponent(1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            context.cgContext.scaleBy(x: scale, y: scale)
            context.cgContext.translateBy(x: -region.minX, y: -region.minY)
            source.layer.render(in: context.cgContext)
        }
        foreground.forEach { $0.isHidden = false }
        let data = sample.cgImage?.dataProvider?.data as Data?
        if !force, layer.contents != nil, let data, data == lastSample {
            unchangedSamples += 1
            if unchangedSamples >= TitleBlurRecipe.fallbackIdleAfterSamples {
                framesPerSecond = TitleBlurRecipe.fallbackIdleFramesPerSecond
            }
            return
        }
        lastSample = data
        unchangedSamples = 0
        framesPerSecond = TitleBlurRecipe.fallbackFramesPerSecond
        layer.contents = Self.blurred(sample.cgImage, sigma: TitleBlurRecipe.fallbackBlurRadius * Double(scale), canvas: canvas)
    }

    private var topmostAncestor: UIView? {
        var top = superview
        while let parent = top?.superview {
            top = parent
        }
        return top
    }

    /// The excluded view and everything painted after it up to `source`: later
    /// siblings of it and of each ancestor, such as a scroll view, its rows, a
    /// heading that scrolls with them, or an overlay. All are currently visible.
    static func foreground(of excluded: UIView, in source: UIView) -> [UIView] {
        var views = [excluded]
        var view = excluded
        while view !== source, let parent = view.superview {
            if let index = parent.subviews.firstIndex(of: view) {
                views += parent.subviews[(index + 1)...]
            }
            view = parent
        }
        return views.filter { !$0.isHidden }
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
