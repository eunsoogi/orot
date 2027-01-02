import UIKit

/// Runs the shipping title-blur sources against real UIKit and Core Image through
/// Mac Catalyst (no Simulator, synthetic content only). It checks that the system
/// material keeps only its blur, that an unrecognized material reports so, and
/// that the app-rendered fallback blurs content while an empty canvas keeps its
/// exact color. On-device iOS compositing is outside this host.
@main
struct TitleBlurMaterialHostRegression {
    static let dark = UIColor.black
    static let light = UIColor(red: 0xF2 / 255, green: 0xF4 / 255, blue: 0xF6 / 255, alpha: 1)

    @MainActor
    static func main() {
        // Line-buffered, so CI logs keep every passed step before a failure.
        setvbuf(stdout, nil, _IOLBF, 0)
        checkSystemMaterial()
        checkUnrecognizedMaterial()
        for (name, canvas) in [("dark", dark), ("light", light)] {
            checkEmptyCanvas(name, canvas)
            checkContentIsBlurred(name, canvas)
        }
        checkFallbackLifecycle()
        checkNoticeMaterial()
        print("Title blur material host check passed")
    }

    static func names(_ layer: CALayer) -> [String] {
        (layer.filters ?? []).compactMap { ($0 as AnyObject).value(forKey: "name") as? String }
    }

    static func has(ancestor: CALayer, _ layer: CALayer) -> Bool {
        var current: CALayer? = layer
        while let next = current {
            if next === ancestor {
                return true
            }
            current = next.superlayer
        }
        return false
    }

    /// Visible layers that can draw: no hidden ancestor on the way down.
    static func visible(_ layer: CALayer) -> [CALayer] {
        guard !layer.isHidden else { return [] }
        return [layer] + (layer.sublayers ?? []).flatMap(visible)
    }

    /// The installed UIKit decides the branch: its material is either stripped to a
    /// clean blur, or reported unrecognized with nothing left drawing, which is
    /// when the shipping surface switches to the app-rendered fallback. The layer
    /// structure is logged so a changed OS layout is visible in CI.
    @MainActor
    static func checkSystemMaterial() {
        for style in [UIUserInterfaceStyle.dark, .light] {
            let material = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
            material.overrideUserInterfaceStyle = style
            material.frame = CGRect(x: 0, y: 0, width: 240, height: 120)
            material.layoutIfNeeded()
            let layers = material.subviews.filter { $0 !== material.contentView }.flatMap { all($0.layer) }
            print("system material \(style.rawValue) layers:", layers.map { "\(type(of: $0))\(names($0))" })
            let recognized = material.keepOnlyBackdropBlur()
            precondition(material.keepOnlyBackdropBlur() == recognized, "stripping must be idempotent")
            let drawing = material.subviews.filter { $0 !== material.contentView }.flatMap { visible($0.layer) }
            guard recognized else {
                precondition(drawing.isEmpty, "an unrecognized material may not draw any tint")
                print("system material \(style.rawValue): unrecognized, app-rendered fallback path")
                continue
            }
            let backdrops = drawing.filter { names($0).contains { TitleBlurRecipe.isBlurFilter(named: $0) } }
            precondition(!backdrops.isEmpty, "the blur must stay")
            for layer in drawing {
                precondition(layer.backgroundColor == nil, "visible fill \(type(of: layer))")
                precondition(names(layer).allSatisfy { TitleBlurRecipe.keepsBackdropFilter(named: $0) },
                             "color filter left: \(names(layer))")
                // Every visible layer is a blur backdrop or one of its ancestors.
                precondition(backdrops.contains { has(ancestor: layer, $0) },
                             "tint or highlight layer left visible: \(type(of: layer))")
            }
            print("system material \(style.rawValue): recognized, blur only")
        }
    }

    static func all(_ layer: CALayer) -> [CALayer] {
        [layer] + (layer.sublayers ?? []).flatMap(all)
    }

    @MainActor
    static func material() -> (UIVisualEffectView, [CALayer]) {
        let material = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
        material.frame = CGRect(x: 0, y: 0, width: 240, height: 120)
        material.layoutIfNeeded()
        return (material, material.subviews.filter { $0 !== material.contentView }.flatMap { all($0.layer) })
    }

    @MainActor
    static func drawing(_ material: UIVisualEffectView) -> [CALayer] {
        material.subviews.filter { $0 !== material.contentView }.flatMap { visible($0.layer) }
    }

    /// Future UIKit layouts: blur filters missing, renamed beyond recognition, or
    /// moved deeper under a tinted container.
    @MainActor
    static func checkUnrecognizedMaterial() {
        let (missing, missingLayers) = material()
        for layer in missingLayers {
            layer.filters = nil
        }
        precondition(!missing.keepOnlyBackdropBlur(), "a material without a blur must be reported")
        precondition(drawing(missing).isEmpty, "no tint may draw while the fallback takes over")

        let (renamed, renamedLayers) = material()
        for layer in renamedLayers where layer.filters?.isEmpty == false {
            layer.filters = layer.filters?.map { _ in NSObject() }
        }
        precondition(!renamed.keepOnlyBackdropBlur(), "unrecognized filters must be reported")
        precondition(drawing(renamed).isEmpty, "unrecognized filters may not draw")

        let (nested, nestedLayers) = material()
        guard let backdrop = nestedLayers.first(where: { names($0).contains("gaussianBlur") }) else {
            // This UIKit exposes no Gaussian backdrop; build one so the nested case still runs.
            let (built, root) = (CALayer(), nested.subviews.first { $0 !== nested.contentView }?.layer ?? nested.layer)
            built.backgroundColor = UIColor.gray.cgColor
            root.addSublayer(built)
            precondition(!nested.keepOnlyBackdropBlur() && drawing(nested).isEmpty, "a fill alone is no blur")
            return
        }
        let deeper = CALayer()
        deeper.filters = backdrop.filters
        deeper.backgroundColor = UIColor.gray.cgColor
        backdrop.filters = nil
        backdrop.addSublayer(deeper)
        precondition(nested.keepOnlyBackdropBlur(), "a deeper blur must still be recognized")
        let left = drawing(nested)
        precondition(left.contains { $0 === deeper } && left.allSatisfy { $0.backgroundColor == nil },
                     "the deeper blur stays and no fill draws")
        precondition(left.allSatisfy { has(ancestor: $0, deeper) }, "only the blur path stays visible")
        precondition(!UIVisualEffectView(effect: nil).keepOnlyBackdropBlur(), "an empty effect is not a blur")
    }

    /// Host content under a full-width fallback, with a bright title painted after it.
    @MainActor
    static func render(_ canvas: UIColor, content: (UIView) -> Void) -> [UInt8] {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: 120))
        root.backgroundColor = canvas
        content(root)
        let host = UIView(frame: root.bounds)
        let title = UIView(frame: CGRect(x: 40, y: 40, width: 80, height: 30))
        title.backgroundColor = .white
        host.addSubview(title)
        let fallback = AppRenderedTitleBlurView(frame: host.bounds)
        fallback.canvasColor = canvas
        host.insertSubview(fallback, at: 0)
        root.addSubview(host)
        fallback.refresh(source: root, force: true)
        precondition(!title.isHidden && !fallback.isHidden, "sampling must restore the foreground")
        let image = (fallback.layer.contents as! CGImage)
        let (width, height) = (image.width, image.height)
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                space: image.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return pixels
    }

    static func rgb(_ color: UIColor) -> [Double] {
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        return [r, g, b].map { Double($0) * 255 }
    }

    @MainActor
    static func checkEmptyCanvas(_ name: String, _ canvas: UIColor) {
        let pixels = render(canvas) { _ in }
        let expected = rgb(canvas)
        var worst = 0.0
        for index in stride(from: 0, to: pixels.count, by: 4) {
            for channel in 0 ..< 3 {
                worst = max(worst, abs(Double(pixels[index + channel]) - expected[channel]))
            }
        }
        // The white title painted after the fallback is not sampled and nothing lifts the canvas.
        precondition(worst <= 1, "\(name) fallback changes an empty canvas by \(worst)/255")
        print("fallback empty \(name) maxDelta=\(worst)/255")
    }

    @MainActor
    static func checkContentIsBlurred(_ name: String, _ canvas: UIColor) {
        // Sharp 2 pt stripes: unblurred they swing 255 between neighbours.
        let pixels = render(canvas) { root in
            for x in stride(from: 0, to: 160, by: 4) {
                let stripe = UIView(frame: CGRect(x: CGFloat(x), y: 0, width: 2, height: 120))
                stripe.backgroundColor = name == "dark" ? .white : .black
                root.addSubview(stripe)
            }
        }
        let width = Int(160 * TitleBlurRecipe.fallbackSampleScale)
        let row = (Int(60 * TitleBlurRecipe.fallbackSampleScale) * width) * 4
        let values = (0 ..< width).map { Double(pixels[row + $0 * 4]) }
        let middle = Array(values[8 ..< width - 8])
        let swing = middle.max()! - middle.min()!
        let mean = middle.reduce(0, +) / Double(middle.count)
        let expected = rgb(canvas)[0] + (127.5 - rgb(canvas)[0]) * (1 - TitleBlurRecipe.canvasPull)
        // Unblurred, the pulled stripes would still swing 255 * (1 - pull).
        let sharp = 255 * (1 - TitleBlurRecipe.canvasPull)
        precondition(swing <= 0.15 * sharp, "\(name) fallback leaves sharp stripes: swing \(swing) of \(sharp)")
        precondition(abs(mean - expected) <= 8, "\(name) fallback content mean \(mean), expected \(expected)")
        print("fallback content \(name) swing=\(swing)/\(sharp) mean=\(mean) expected=\(expected)")
    }
}
