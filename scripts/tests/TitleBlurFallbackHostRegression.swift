import UIKit

/// The shipping ComposerGlassSurfaceView with an unrecognized material, mounted
/// the way React Native's new architecture mounts it, through Mac Catalyst with
/// synthetic views only. No display-link tick runs here: every image is the one
/// drawn synchronously by props and layout. The host has no UIWindow, so the
/// appearance-trait path is outside it; a theme switch arrives as a new canvas.
extension TitleBlurMaterialHostRegression {
    @MainActor
    static func checkFallbackLifecycle() {
        // A headless runner can report Reduce Transparency; the blur path is pinned below.
        print("reduce transparency reported: \(UIAccessibility.isReduceTransparencyEnabled)")
        for (name, canvas) in [("dark", dark), ("light", light)] {
            checkFabricMount(name, canvas)
            checkScrollingHeading(name, canvas)
        }
        checkReduceTransparencyPaths()
        checkFirstLayout()
        checkCanvasSwitch()
        checkSystemBlurReturns()
        checkIdleRate()
        checkForegroundSampling()
    }

    /// The blur path, whatever the host reports for Reduce Transparency.
    @MainActor
    static func useBlur(_ surface: ComposerGlassSurfaceView) {
        if UIAccessibility.isReduceTransparencyEnabled {
            surface.updateMaterial(reduceTransparencyEnabled: false)
        }
    }

    /// Makes the surface's material unrecognized (as on the CI runner) and lays it out.
    @MainActor
    static func unrecognize(_ surface: ComposerGlassSurfaceView) {
        for layer in surface.subviews.filter({ $0 !== surface.contentView }).flatMap({ all($0.layer) }) {
            layer.filters = nil
        }
        surface.setNeedsLayout()
        surface.layoutIfNeeded()
    }

    static func fallback(_ surface: ComposerGlassSurfaceView) -> AppRenderedTitleBlurView? {
        surface.contentView.subviews.compactMap { $0 as? AppRenderedTitleBlurView }.first
    }

    /// React sets props on a .zero view before mounting it.
    @MainActor
    static func titleSurface(_ canvas: UIColor) -> ComposerGlassSurfaceView {
        let surface = ComposerGlassSurfaceView()
        surface.taperedMaterialHeight = 118
        surface.solidTaperBottomInset = 40
        surface.canvasColor = canvas
        useBlur(surface)
        unrecognize(surface)
        precondition(fallback(surface) != nil, "an unrecognized material uses the fallback: effect=\(String(describing: surface.effect)) "
            + "contentSubviews=\(surface.contentView.subviews.map { type(of: $0) })")
        precondition(drawing(surface).isEmpty, "the stripped material draws nothing beside it")
        precondition(surface.contentView.backgroundColor == .clear, "the fallback alone pulls toward the canvas")
        return surface
    }

    static func pixels(_ view: UIView) -> [UInt8]? {
        guard let contents = view.layer.contents else { return nil }
        let image = contents as! CGImage
        let (width, height) = (image.width, image.height)
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return pixels
    }

    static func worstDelta(_ pixels: [UInt8]?, from canvas: UIColor) -> Double {
        guard let pixels else { return .infinity }
        let expected = rgb(canvas)
        var worst = 0.0
        for index in stride(from: 0, to: pixels.count, by: 4) {
            for channel in 0 ..< 3 {
                worst = max(worst, abs(Double(pixels[index + channel]) - expected[channel]))
            }
        }
        return worst
    }

    /// Fabric wraps the legacy view once more: host -> material frame -> interop
    /// wrapper -> surface, with the profile title beside the frame in the host.
    @MainActor
    static func fabricHost(_ surface: ComposerGlassSurfaceView, in root: UIView, ink: UIColor) -> UIView {
        let host = UIView(frame: CGRect(x: 0, y: 60, width: 160, height: 66))
        let frame = UIView(frame: CGRect(x: 0, y: -60, width: 160, height: 178))
        let wrapper = UIView(frame: frame.bounds)
        wrapper.addSubview(surface)
        frame.addSubview(wrapper)
        host.addSubview(frame)
        let title = UIView(frame: CGRect(x: 24, y: 12, width: 112, height: 40))
        title.backgroundColor = ink
        host.addSubview(title)
        root.addSubview(host)
        surface.frame = wrapper.bounds
        return host
    }

    /// [QA 3A] Props before mounting and the Fabric depth: the title beside the
    /// material is never sampled, so an empty canvas gets no halo.
    @MainActor
    static func checkFabricMount(_ name: String, _ canvas: UIColor) {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 178))
        root.backgroundColor = canvas
        let surface = titleSurface(canvas)
        _ = fabricHost(surface, in: root, ink: name == "dark" ? light : dark)
        root.layoutIfNeeded()
        let worst = worstDelta(pixels(fallback(surface)!), from: canvas)
        precondition(worst <= 1, "\(name) Fabric title halo \(worst)/255")
        print("fabric mount \(name) maxDelta=\(worst)/255")
    }

    /// [QA 3B] Large text: the library heading and rows scroll in a sibling drawn
    /// after the material host, and an overlay sits above the screen.
    @MainActor
    static func checkScrollingHeading(_ name: String, _ canvas: UIColor) {
        let ink = name == "dark" ? light : dark
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 178))
        root.backgroundColor = canvas
        let library = UIView(frame: root.bounds)
        root.addSubview(library)
        let surface = titleSurface(canvas)
        _ = fabricHost(surface, in: library, ink: .clear)
        let scroll = UIScrollView(frame: library.bounds)
        for frame in [CGRect(x: 16, y: 64, width: 128, height: 54), CGRect(x: 16, y: 124, width: 60, height: 50)] {
            let row = UIView(frame: frame)
            row.backgroundColor = ink
            scroll.addSubview(row)
        }
        library.addSubview(scroll)
        let overlay = UIView(frame: CGRect(x: 110, y: 0, width: 50, height: 40))
        overlay.backgroundColor = ink
        root.addSubview(overlay)
        root.layoutIfNeeded()
        precondition(!scroll.isHidden && !overlay.isHidden, "sampling must restore the foreground")
        let worst = worstDelta(pixels(fallback(surface)!), from: canvas)
        precondition(worst <= 1, "\(name) scrolling heading sampled \(worst)/255")
        print("scrolling heading \(name) maxDelta=\(worst)/255")
    }

    /// [QA 3C] Mounted at .zero, the first Yoga layout already shows blurred content.
    @MainActor
    static func checkFirstLayout() {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 178))
        root.backgroundColor = dark
        for x in stride(from: 0, to: 160, by: 4) {
            let stripe = UIView(frame: CGRect(x: CGFloat(x), y: 0, width: 2, height: 178))
            stripe.backgroundColor = .white
            root.addSubview(stripe)
        }
        let surface = titleSurface(dark)
        let wrapper = UIView()
        wrapper.addSubview(surface)
        root.addSubview(wrapper)
        precondition(fallback(surface)?.layer.contents == nil, "nothing to draw at .zero")
        wrapper.frame = root.bounds
        surface.frame = wrapper.bounds
        root.layoutIfNeeded()
        guard let image = pixels(fallback(surface)!) else { preconditionFailure("the first layout must draw") }
        let width = Int(160 * TitleBlurRecipe.fallbackSampleScale)
        let row = Int(60 * TitleBlurRecipe.fallbackSampleScale) * width * 4
        let values = (8 ..< width - 8).map { Double(image[row + $0 * 4]) }
        let swing = values.max()! - values.min()!
        precondition(swing <= 0.15 * 255 * (1 - TitleBlurRecipe.canvasPull), "first layout shows sharp stripes: \(swing)")
        print("first layout draws blurred: swing=\(swing)/255")
    }

    /// [QA 3D] A theme switch reaches the surface as React's new canvas and redraws at once.
    @MainActor
    static func checkCanvasSwitch() {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 178))
        root.backgroundColor = light
        let surface = titleSurface(light)
        _ = fabricHost(surface, in: root, ink: dark)
        root.layoutIfNeeded()
        root.backgroundColor = dark
        surface.canvasColor = dark
        useBlur(surface)
        let rebuilt = fallback(surface) == nil
        if rebuilt {
            // UIKit rebuilt its material for the new update; keep it unrecognized.
            unrecognize(surface)
        }
        let worst = worstDelta(pixels(fallback(surface)!), from: dark)
        precondition(worst <= 1, "light frame left after the switch: \(worst)/255")
        print("canvas switch light->dark maxDelta=\(worst)/255 uikitRebuilt=\(rebuilt)")
    }

    /// Nothing is locked in: once UIKit's blur is recognized again, it draws alone.
    @MainActor
    static func checkSystemBlurReturns() {
        let surface = ComposerGlassSurfaceView()
        surface.taperedMaterialHeight = 118
        surface.canvasColor = dark
        useBlur(surface)
        surface.frame = CGRect(x: 0, y: 0, width: 160, height: 178)
        surface.layoutIfNeeded()
        let layers = surface.subviews.filter { $0 !== surface.contentView }.flatMap { all($0.layer) }
        let saved = layers.map(\.filters)
        guard saved.contains(where: { ($0 ?? []).contains { TitleBlurRecipe.isBlurFilter(named: ($0 as AnyObject).value(forKey: "name") as? String) } }) else {
            print("system blur return: this UIKit builds no blur backdrop, not applicable")
            return
        }
        unrecognize(surface)
        precondition(fallback(surface) != nil, "fallback while unrecognized")
        for (layer, filters) in zip(layers, saved) {
            layer.filters = filters
        }
        surface.setNeedsLayout()
        surface.layoutIfNeeded()
        precondition(fallback(surface) == nil, "a recognized blur replaces the fallback")
        precondition(surface.contentView.backgroundColor == dark.withAlphaComponent(TitleBlurRecipe.canvasPull),
                     "the system blur takes the canvas pull back")
        print("system blur return: fallback removed, canvas pull restored")
    }

    /// [P1] Resting content lowers the resample rate; any change restores it.
    @MainActor
    static func checkIdleRate() {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 120))
        root.backgroundColor = dark
        let fallback = AppRenderedTitleBlurView(frame: root.bounds)
        fallback.canvasColor = dark
        root.addSubview(fallback)
        fallback.refresh(force: true)
        let first = fallback.layer.contents as AnyObject?
        for _ in 0 ..< TitleBlurRecipe.fallbackIdleAfterSamples {
            fallback.refresh()
        }
        precondition(fallback.layer.contents as AnyObject? === first, "an unchanged sample keeps the last blur")
        precondition(fallback.framesPerSecond == TitleBlurRecipe.fallbackIdleFramesPerSecond, "resting content must idle")
        let stripe = UIView(frame: CGRect(x: 60, y: 0, width: 20, height: 120))
        stripe.backgroundColor = .white
        root.insertSubview(stripe, belowSubview: fallback)
        fallback.refresh()
        precondition(fallback.layer.contents as AnyObject? !== first, "changed content redraws")
        precondition(fallback.framesPerSecond == TitleBlurRecipe.fallbackFramesPerSecond, "moving content resumes the full rate")
        print("idle rate: \(TitleBlurRecipe.fallbackIdleFramesPerSecond) fps at rest, \(TitleBlurRecipe.fallbackFramesPerSecond) fps on change")
    }
}
