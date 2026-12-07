import UIKit

/// Mount order, painter order and refresh timing of the title blur, through Mac
/// Catalyst with synthetic views only. The host has no UIWindow, so the on-screen
/// decision itself is outside it; everything before and after it is checked here.
extension TitleBlurMaterialHostRegression {
    @MainActor
    static func checkFallbackLifecycle() {
        checkSurfaceWaitsForWindow()
        for (name, canvas) in [("dark", dark), ("light", light)] {
            checkTitleHostResolvedLate(name, canvas)
            checkForegroundIsNotSampled(name, canvas)
        }
        checkImmediateRefresh()
        checkIdleRate()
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

    static func worstDelta(_ pixels: [UInt8], from canvas: UIColor) -> Double {
        let expected = rgb(canvas)
        var worst = 0.0
        for index in stride(from: 0, to: pixels.count, by: 4) {
            for channel in 0 ..< 3 {
                worst = max(worst, abs(Double(pixels[index + channel]) - expected[channel]))
            }
        }
        return worst
    }

    /// [P0-1] React sets the props before the material has a window or a size.
    /// Whatever UIKit has built by then, the surface may not lock in the fallback.
    @MainActor
    static func checkSurfaceWaitsForWindow() {
        let surface = ComposerGlassSurfaceView()
        surface.taperedMaterialHeight = 118
        surface.canvasColor = dark
        precondition(surface.effect is UIBlurEffect, "a material without a window must stay undecided")
        surface.frame = CGRect(x: 0, y: 0, width: 600, height: 178)
        surface.layoutIfNeeded()
        // An unrecognized layout (as on the CI runner): still no window, so no fallback.
        for layer in surface.subviews.filter({ $0 !== surface.contentView }).flatMap({ all($0.layer) }) {
            layer.filters = nil
        }
        surface.setNeedsLayout()
        surface.layoutIfNeeded()
        precondition(surface.effect is UIBlurEffect, "layout without a window must not lock in the fallback")
        precondition(!surface.contentView.subviews.contains { $0 is AppRenderedTitleBlurView },
                     "no fallback before the material is on screen")
        precondition(drawing(surface).isEmpty, "an undecided material draws no tint")
        // Once attached, the title host is two levels up, wherever React put it.
        let host = UIView(), frame = UIView()
        host.addSubview(frame)
        frame.addSubview(surface)
        precondition(surface.titleHost === host, "the title host resolves after mounting")
        print("surface waits for its window: effect kept, no fallback, nothing drawing")
    }

    /// [P0-1] The fallback resolves the title host at every sample, so a host that
    /// React attaches later is still left out and its title does not blur itself.
    @MainActor
    static func checkTitleHostResolvedLate(_ name: String, _ canvas: UIColor) {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 120))
        root.backgroundColor = canvas
        let materialFrame = UIView(frame: root.bounds)
        let fallback = AppRenderedTitleBlurView(frame: root.bounds)
        fallback.canvasColor = canvas
        fallback.resolveExcludedView = { [weak materialFrame] in materialFrame?.superview }
        materialFrame.addSubview(fallback)
        let host = UIView(frame: root.bounds)
        let title = UIView(frame: CGRect(x: 40, y: 40, width: 80, height: 30))
        title.backgroundColor = name == "dark" ? .white : .black
        host.addSubview(materialFrame)
        host.addSubview(title)
        root.addSubview(host)
        fallback.refresh(source: root, force: true)
        let worst = worstDelta(pixels(fallback)!, from: canvas)
        precondition(worst <= 1, "\(name) title blurs into its own material: \(worst)/255")
        print("late title host \(name) maxDelta=\(worst)/255")
    }

    /// [P0-2] Only what is painted before the title host is behind it: a scroll
    /// view drawn after it, with a scrolling heading, rows and an empty-list
    /// message, and an overlay above an ancestor are never sampled.
    @MainActor
    static func checkForegroundIsNotSampled(_ name: String, _ canvas: UIColor) {
        let ink: UIColor = name == "dark" ? .white : .black
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 120))
        root.backgroundColor = canvas
        let screen = UIView(frame: root.bounds)
        root.addSubview(screen)
        let host = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 80))
        screen.addSubview(host)
        let fallback = AppRenderedTitleBlurView(frame: host.bounds)
        fallback.canvasColor = canvas
        fallback.excludedView = host
        host.addSubview(fallback)
        let scroll = UIScrollView(frame: screen.bounds)
        for frame in [CGRect(x: 16, y: 20, width: 128, height: 34), CGRect(x: 16, y: 64, width: 60, height: 60)] {
            let foreground = UIView(frame: frame)
            foreground.backgroundColor = ink
            scroll.addSubview(foreground)
        }
        screen.addSubview(scroll)
        let overlay = UIView(frame: CGRect(x: 100, y: 0, width: 60, height: 40))
        overlay.backgroundColor = ink
        root.addSubview(overlay)
        fallback.refresh(source: root, force: true)
        precondition(!scroll.isHidden && !overlay.isHidden && !host.isHidden, "sampling must restore the foreground")
        let worst = worstDelta(pixels(fallback)!, from: canvas)
        precondition(worst <= 1, "\(name) foreground is sampled into the material: \(worst)/255")
        print("foreground excluded \(name) maxDelta=\(worst)/255")
    }

    /// [P1] A new size and a new canvas redraw at once, not on the next tick. A
    /// theme switch reaches the fallback as React's new canvas color; the host has
    /// no window to carry appearance traits, so the trait path is not run here.
    @MainActor
    static func checkImmediateRefresh() {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 120))
        root.backgroundColor = dark
        let fallback = AppRenderedTitleBlurView(frame: CGRect(x: 0, y: 0, width: 80, height: 40))
        fallback.canvasColor = dark
        root.addSubview(fallback)
        fallback.frame.size = CGSize(width: 160, height: 80)
        fallback.layoutIfNeeded()
        let image = fallback.layer.contents.map { $0 as! CGImage }
        let expected = Int(160 * TitleBlurRecipe.fallbackSampleScale)
        precondition(image?.width == expected, "a new size must redraw at once, got \(String(describing: image?.width))")
        precondition(worstDelta(pixels(fallback)!, from: dark) <= 1, "dark canvas expected")
        root.backgroundColor = light
        fallback.canvasColor = light
        let worst = worstDelta(pixels(fallback)!, from: light)
        precondition(worst <= 1, "a new canvas must redraw at once: \(worst)/255 from light")
        print("immediate refresh: size and canvas redrawn without a tick")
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
