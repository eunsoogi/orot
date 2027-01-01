import UIKit

/// The backing of the notice below the message field, with the shipping material
/// and taper through Mac Catalyst. The transcript is synthetic: a blue question
/// bubble with white strokes, an answer bubble with text-colored strokes, and
/// nothing. The pixels are those of the app-rendered blur; for the system blur the
/// check reads its declared radius, because UIKit composites it outside the app.
extension TitleBlurMaterialHostRegression {
    /// Points above the bottom edge: the notice's lines and what is around them,
    /// as `ComposerNotice` and `FloatingComposerSurface` lay them out.
    struct NoticeCase {
        let name: String
        let lines: CGFloat
        /// Stroke width of the message text behind it.
        let stroke: CGFloat
        static let gap: CGFloat = 4
        static let bottomInset: CGFloat = 4
        static let reach: CGFloat = 32
        var height: CGFloat {
            Self.reach + Self.gap + lines + Self.bottomInset
        }
    }

    static func color(_ hex: Int) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }

    static func contrast(_ first: [Double], _ second: [Double]) -> Double {
        func luminance(_ color: [Double]) -> Double {
            let linear = color.map { $0 / 255 <= 0.04045 ? $0 / 255 / 12.92 : pow(($0 / 255 + 0.055) / 1.055, 2.4) }
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
        }
        let (a, b) = (luminance(first), luminance(second))
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    /// The installed mask's alpha at a distance (0...1) from the top edge.
    static func maskAlpha(_ mask: CAGradientLayer, at y: Double) -> Double {
        let position = mask.startPoint.y > mask.endPoint.y ? 1 - y : y
        let stops = (mask.locations ?? []).map(\.doubleValue)
        let alphas = ((mask.colors as? [CGColor]) ?? []).map { Double($0.alpha) }
        guard let next = stops.firstIndex(where: { $0 >= position }) else { return alphas.last ?? 0 }
        guard next > 0, stops[next] > stops[next - 1] else { return alphas[next] }
        let share = (position - stops[next - 1]) / (stops[next] - stops[next - 1])
        return alphas[next - 1] + (alphas[next] - alphas[next - 1]) * share
    }

    @MainActor
    static func checkNoticeMaterial() {
        let cases = [NoticeCase(name: "normal text", lines: 18, stroke: 2), NoticeCase(name: "largest text", lines: 112, stroke: 6)]
        // Canvas, notice text, answer bubble; the question bubble is the same blue in both.
        let appearances = [("light", 0xF2F4F6, 0x191F28, 0xFFFFFF), ("dark", 0x000000, 0xF2F4F6, 0x1C222A)]
        for notice in cases {
            for (name, canvas, text, answer) in appearances {
                checkNotice(notice, "\(name) question", canvas: color(canvas), text: color(text), bubble: color(0x1B64DA), strokes: .white)
                checkNotice(notice, "\(name) answer", canvas: color(canvas), text: color(text), bubble: color(answer), strokes: color(text))
                checkNotice(notice, "\(name) no message", canvas: color(canvas), text: color(text), bubble: color(canvas), strokes: color(canvas))
            }
            checkSolidNotice(notice)
        }
    }

    @MainActor
    static func noticeSurface(_ notice: NoticeCase, canvas: UIColor, in root: UIView) -> ComposerGlassSurfaceView {
        let surface = ComposerGlassSurfaceView()
        surface.taperedMaterialHeight = NoticeCase.reach
        surface.solidTaperBottomInset = NoticeCase.reach
        surface.tapersUpward = true
        surface.canvasColor = canvas
        root.addSubview(surface)
        surface.frame = CGRect(x: 0, y: 0, width: 160, height: notice.height)
        return surface
    }

    @MainActor
    static func checkNotice(_ notice: NoticeCase, _ name: String, canvas: UIColor, text: UIColor, bubble: UIColor, strokes: UIColor) {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: notice.height))
        root.backgroundColor = canvas
        let message = UIView(frame: CGRect(x: 40, y: 0, width: 120, height: notice.height))
        message.backgroundColor = bubble
        for x in stride(from: notice.stroke, to: 120, by: notice.stroke * 2) {
            let stroke = UIView(frame: CGRect(x: x, y: 0, width: notice.stroke, height: notice.height))
            stroke.backgroundColor = strokes
            message.addSubview(stroke)
        }
        root.addSubview(message)
        let surface = noticeSurface(notice, canvas: canvas, in: root)
        useBlur(surface)
        checkSystemBlurRadius(surface)
        unrecognize(surface)
        guard let blurred = fallback(surface), let image = pixels(blurred), let mask = surface.mask?.layer as? CAGradientLayer else {
            preconditionFailure("\(notice.name) \(name): no material")
        }
        // Nothing starts abruptly at the top, and every line stands on the whole material.
        precondition(maskAlpha(mask, at: 0) == 0, "\(notice.name) \(name): hard top edge")
        let firstLine = NoticeCase.reach + NoticeCase.gap
        for y in stride(from: firstLine, through: notice.height, by: 1) {
            precondition(maskAlpha(mask, at: y / notice.height) == 1, "\(notice.name) \(name): line at \(y) is not covered")
        }
        let scale = CGFloat(TitleBlurRecipe.fallbackSampleScale)
        let width = Int(160 * scale)
        var lowest = Double.infinity
        var letters = 0.0
        for row in Int(ceil(firstLine * scale)) ..< Int((firstLine + notice.lines) * scale) {
            let line = (0 ..< width).map { x in (0 ..< 3).map { Double(image[(row * width + x) * 4 + $0]) } }
            lowest = min(lowest, line.map { contrast(rgb(text), $0) }.min()!)
            // Inside the bubble only strokes vary: compare columns one stroke apart.
            let step = max(1, Int(notice.stroke * scale))
            for x in Int(70 * scale) ..< Int(130 * scale) {
                letters = max(letters, contrast(line[x], line[x + step]))
            }
        }
        // Without the material, the notice meets the bubble or a stroke directly.
        let bare = min(contrast(rgb(text), rgb(bubble)), contrast(rgb(text), rgb(strokes)))
        if !name.hasSuffix("no message") {
            precondition(bare < 4.5 && contrast(rgb(bubble), rgb(strokes)) > 4.5, "\(name): the control must reproduce the report")
        }
        precondition(lowest >= 4.5, "\(notice.name) \(name): notice contrast \(lowest)")
        precondition(letters < 1.05, "\(notice.name) \(name): message letters keep a contrast of \(letters)")
        if name.hasSuffix("no message") {
            precondition(worstDelta(image, from: canvas) <= 1, "\(notice.name) \(name): a strip in another color")
        }
        print("notice \(notice.name), \(name): contrast \(lowest) (bare \(bare)), letters \(letters)")
    }

    /// Where UIKit's own blur draws, it spreads strokes at least as far as the measured one.
    @MainActor
    static func checkSystemBlurRadius(_ surface: ComposerGlassSurfaceView) {
        surface.layoutIfNeeded()
        guard fallback(surface) == nil else { return }
        let radii = drawing(surface).flatMap { $0.filters ?? [] }.map { $0 as AnyObject }
            .filter { TitleBlurRecipe.isBlurFilter(named: $0.value(forKey: "name") as? String) }
            .compactMap { ($0.value(forKey: "inputRadius") as? NSNumber)?.doubleValue }
        precondition(!radii.isEmpty && radii.allSatisfy { $0 >= TitleBlurRecipe.fallbackBlurRadius }, "the system blur is weaker: \(radii)")
    }

    /// Reduce Transparency: solid from the field's bottom edge down, nothing above it.
    @MainActor
    static func checkSolidNotice(_ notice: NoticeCase) {
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 160, height: notice.height))
        let surface = noticeSurface(notice, canvas: light, in: root)
        surface.updateMaterial(reduceTransparencyEnabled: true)
        surface.layoutIfNeeded()
        guard let mask = surface.mask?.layer as? CAGradientLayer else { preconditionFailure("no solid mask") }
        precondition(surface.effect == nil && surface.backgroundColor == light, "solid canvas only")
        precondition(maskAlpha(mask, at: (NoticeCase.reach - 1) / notice.height) == 0, "the solid backing covers the field's sides")
        precondition(maskAlpha(mask, at: (NoticeCase.reach + 1) / notice.height) == 1, "the solid backing misses the notice")
        print("notice \(notice.name): solid with Reduce Transparency")
    }

    /// A real UIKit text field in the later composer column must not change its
    /// view state even during the synchronous sample (no window/keyboard here).
    @MainActor
    static func checkForegroundSampling() {
        let root = SamplingRoot(frame: CGRect(x: 0, y: 0, width: 160, height: 120))
        root.backgroundColor = dark
        let blur = AppRenderedTitleBlurView(frame: root.bounds)
        blur.canvasColor = dark
        let column = UIView(frame: root.bounds)
        column.backgroundColor = .white
        let field = UITextField(frame: CGRect(x: 16, y: 30, width: 120, height: 30))
        field.text = "synthetic input"
        field.isAccessibilityElement = true
        field.accessibilityLabel = "Synthetic input"
        column.addSubview(field)
        let mask = UIView(frame: column.bounds)
        mask.backgroundColor = .white
        column.mask = mask
        let hidden = UIView(frame: root.bounds)
        hidden.isHidden = true
        root.addSubview(blur)
        root.addSubview(column)
        root.addSubview(hidden)
        let start = field.position(from: field.beginningOfDocument, offset: 2)!
        let end = field.position(from: field.beginningOfDocument, offset: 5)!
        field.selectedTextRange = field.textRange(from: start, to: end)
        func assertViewState() {
            precondition(!column.isHidden && column.alpha == 1, "sampling changed the foreground view visibility")
            precondition(column.superview === root && column.layer.superlayer === root.layer && field.superview === column, "sampling changed foreground hierarchy")
            precondition(column.mask === mask && hidden.isHidden, "sampling changed a UIKit mask or hidden sibling")
            precondition(field.isAccessibilityElement && field.accessibilityLabel == "Synthetic input", "sampling changed the input accessibility state")
            precondition(field.selectedTextRange?.start == start && field.selectedTextRange?.end == end, "sampling changed the selection")
        }
        var observed = false
        (root.layer as! SamplingRootLayer).duringRender = {
            observed = true
            assertViewState()
        }
        blur.refresh(source: root, force: true)
        (root.layer as! SamplingRootLayer).duringRender = nil
        precondition(observed, "the shipping sample must render the source")
        assertViewState()
        precondition(column.layer.mask === mask.layer && hidden.layer.mask == nil, "sampling did not restore masks unchanged")
        precondition(worstDelta(pixels(blur), from: dark) <= 1, "sampling included the foreground")
        print("foreground sample: view state, selection, accessibility metadata, existing masks and pixels preserved")
    }
}

private final class SamplingRoot: UIView {
    override class var layerClass: AnyClass {
        SamplingRootLayer.self
    }
}

private final class SamplingRootLayer: CALayer {
    var duringRender: (() -> Void)?
    override func render(in context: CGContext) {
        duringRender?()
        super.render(in: context)
    }
}
