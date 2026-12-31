import UIKit

/// A material-only backing keeps React's text input, focus and actions in their own hierarchy.
/// It never consumes touches or becomes an accessibility element.
final class ComposerGlassSurfaceView: UIVisualEffectView {
    private let maximumCornerRadius: CGFloat?
    private let scheduleMask = UIView()
    private let taperedMask = HeaderMaterialMask()
    private var installedTaper: (start: CGFloat, end: CGFloat, solid: Bool, upward: Bool) = (0, 0, false, false)
    private var titleBlurInstalled = false
    private var appliedBoxCorners: CGFloat?
    private var appRenderedBlur: AppRenderedTitleBlurView?
    @objc var solidTaperBottomInset: CGFloat = 0 {
        didSet { setNeedsLayout() }
    }

    /// Text at the bottom of a screen is covered from below, so its taper fades out
    /// at the top edge; the solid inset then counts from that edge too.
    @objc var tapersUpward = false {
        didSet { setNeedsLayout() }
    }

    /// The caller's screen canvas. The title blur pulls content toward it and
    /// Reduce Transparency fills with it, so an empty canvas never changes color.
    @objc var canvasColor: UIColor? {
        didSet { updateMaterial(reduceTransparencyEnabled: UIAccessibility.isReduceTransparencyEnabled) }
    }

    @objc var taperedMaterialHeight: CGFloat = 0 {
        didSet {
            updateMaterial(reduceTransparencyEnabled: UIAccessibility.isReduceTransparencyEnabled)
            setNeedsLayout()
        }
    }

    private var tapered: Bool {
        taperedMaterialHeight.isFinite && taperedMaterialHeight > 0
    }

    @objc var roundedBoxCornerRadius: CGFloat = 0 {
        didSet { setNeedsLayout() }
    }

    @objc var rectangularMaterial = false {
        didSet {
            updateMaterial(reduceTransparencyEnabled: UIAccessibility.isReduceTransparencyEnabled)
            setNeedsLayout()
        }
    }

    init(maximumCornerRadius: CGFloat? = 28) {
        self.maximumCornerRadius = maximumCornerRadius
        super.init(effect: nil)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        layer.cornerCurve = .continuous
        clipsToBounds = true
        scheduleMask.backgroundColor = UIColor.black.withAlphaComponent(0.82)
        updateMaterial(reduceTransparencyEnabled: UIAccessibility.isReduceTransparencyEnabled)
        NotificationCenter.default.addObserver(self, selector: #selector(reduceTransparencyPreferenceChanged),
                                               name: UIAccessibility.reduceTransparencyStatusDidChangeNotification,
                                               object: nil)
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: ComposerGlassSurfaceView, _) in
                view.keepTitleBlurColorless()
            }
        }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("ComposerGlassSurfaceView is created by its view manager")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let square = rectangularMaterial || tapered
        let requestedBox = roundedBoxCornerRadius
        let box = min(requestedBox, bounds.width / 2, bounds.height / 2)
        let boxRadius: CGFloat? = !square && requestedBox.isFinite && box > 0 ? box : nil
        if #available(iOS 26.0, *), boxRadius != appliedBoxCorners {
            // UIKit uses its own optical shape for Glass; a layer radius alone is not the optical radius.
            cornerConfiguration = boxRadius.map { UICornerConfiguration.corners(radius: .fixed(Double($0))) } ?? .capsule()
            appliedBoxCorners = boxRadius
        }
        layer.cornerRadius = boxRadius ?? (square ? 0 : min(maximumCornerRadius ?? bounds.width / 2, bounds.height / 2))
        updateBackdropMask()
        keepTitleBlurColorless()
    }

    @available(iOS, introduced: 8.0, deprecated: 17.0)
    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        // The iOS 17 registration already owns this update when available.
        if #unavailable(iOS 17.0), traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) {
            keepTitleBlurColorless()
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    func updateMaterial(reduceTransparencyEnabled: Bool) {
        // Only the tapered title blur takes the canvas; other materials keep their fills.
        let canvas = tapered ? canvasColor : nil
        contentView.backgroundColor = .clear
        // Every update first retries the system blur; the fallback returns only if needed.
        appRenderedBlur?.removeFromSuperview()
        appRenderedBlur = nil
        guard !reduceTransparencyEnabled else {
            effect = nil
            backgroundColor = canvas ?? .secondarySystemBackground
            updateBackdropMask()
            return
        }
        backgroundColor = .clear
        if !tapered, titleBlurInstalled {
            // Drop the stripped title-blur layers so the next material builds whole.
            effect = nil
        }
        titleBlurInstalled = tapered
        if tapered {
            // A blur only: the system material's tint, saturation and luminance
            // layers are dropped, and content is pulled toward the canvas, so an
            // empty canvas keeps its own color under the title in both appearances.
            effect = UIBlurEffect(style: .systemThinMaterial)
            contentView.backgroundColor = canvas?.withAlphaComponent(TitleBlurRecipe.canvasPull) ?? .clear
            keepTitleBlurColorless()
        } else if rectangularMaterial {
            effect = UIBlurEffect(style: .systemUltraThinMaterial)
        } else if #available(iOS 26.0, *) {
            effect = UIGlassEffect(style: .regular)
        } else {
            effect = UIBlurEffect(style: .systemMaterial)
        }
        updateBackdropMask()
    }

    /// UIKit rebuilds material layers on effect, layout and appearance changes, so
    /// this decides again each time: a recognized system blur draws alone; an
    /// unrecognized one is stripped to nothing and the app-rendered fallback blurs
    /// instead. Nothing is locked in, so a material that UIKit had not finished
    /// building returns to the system blur on a later layout.
    private func keepTitleBlurColorless() {
        guard tapered, effect is UIBlurEffect else { return }
        let canvas = canvasColor
        guard !keepOnlyBackdropBlur() else {
            if let fallback = appRenderedBlur {
                fallback.removeFromSuperview()
                appRenderedBlur = nil
                contentView.backgroundColor = canvas?.withAlphaComponent(TitleBlurRecipe.canvasPull) ?? .clear
                updateBackdropMask()
            }
            return
        }
        // The fallback pulls toward the canvas itself; the content view stays clear.
        contentView.backgroundColor = .clear
        if let fallback = appRenderedBlur {
            fallback.refresh(force: true)
            return
        }
        let fallback = AppRenderedTitleBlurView(frame: contentView.bounds)
        fallback.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        fallback.canvasColor = canvas ?? .clear
        contentView.addSubview(fallback)
        appRenderedBlur = fallback
        // Draw now; the display link only follows later content changes.
        fallback.refresh(force: true)
        updateBackdropMask()
    }

    private func updateBackdropMask() {
        if tapered, !bounds.isEmpty {
            let frame = CGRect(origin: .zero, size: bounds.size)
            let solid = effect == nil
            // Keep the original solid fallback clear of the photo row even as blur extends into it.
            let inset = solid && solidTaperBottomInset.isFinite ? max(0, solidTaperBottomInset) : 0
            let taper = (start: max(0, 1 - taperedMaterialHeight / frame.height), end: max(0, 1 - inset / frame.height), solid: solid, upward: tapersUpward)
            guard mask !== taperedMask || taperedMask.frame != frame || installedTaper != taper else { return }
            taperedMask.frame = frame
            taperedMask.setTaper(start: min(taper.start, taper.end), end: taper.end, solid: solid, upward: tapersUpward)
            installedTaper = taper
            // Apply to UIVisualEffectView itself; UIKit copies to its internal backdrop views.
            mask = taperedMask
            return
        }
        guard rectangularMaterial, effect is UIBlurEffect, !bounds.isEmpty else {
            if mask != nil {
                mask = nil
            }
            return
        }

        // Reinstall after size changes so UIKit copies the full mask to its effect views.
        let frame = CGRect(origin: .zero, size: bounds.size)
        guard mask == nil || scheduleMask.frame != frame else { return }
        scheduleMask.frame = frame
        mask = scheduleMask
    }

    @objc private func reduceTransparencyPreferenceChanged() {
        updateMaterial(reduceTransparencyEnabled: UIAccessibility.isReduceTransparencyEnabled)
    }
}
