import React
import UIKit

/// A material-only backing keeps React's text input, focus and actions in their own hierarchy.
/// It never consumes touches or becomes an accessibility element.
final class ComposerGlassSurfaceView: UIVisualEffectView {
    private let maximumCornerRadius: CGFloat?
    private let scheduleMask = UIView()
    private let taperedMask = HeaderMaterialMask()
    private var installedTaper: (start: CGFloat, end: CGFloat, solid: Bool) = (0, 0, false)
    @objc var solidTaperBottomInset: CGFloat = 0 {
        didSet { setNeedsLayout() }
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
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("ComposerGlassSurfaceView is created by its view manager")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = rectangularMaterial || tapered ? 0 : min(maximumCornerRadius ?? bounds.width / 2, bounds.height / 2)
        updateBackdropMask()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    func updateMaterial(reduceTransparencyEnabled: Bool) {
        // The gallery uses a light contrast scrim; the mask fades both tint and blur.
        contentView.backgroundColor = tapered && !reduceTransparencyEnabled
            ? UIColor.systemBackground.withAlphaComponent(0.18)
            : .clear
        guard !reduceTransparencyEnabled else {
            effect = nil
            backgroundColor = .secondarySystemBackground
            updateBackdropMask()
            return
        }
        backgroundColor = .clear
        if tapered {
            effect = UIBlurEffect(style: .systemThinMaterial)
        } else if rectangularMaterial {
            effect = UIBlurEffect(style: .systemUltraThinMaterial)
        } else if #available(iOS 26.0, *) {
            effect = UIGlassEffect(style: .regular)
        } else {
            effect = UIBlurEffect(style: .systemMaterial)
        }
        updateBackdropMask()
    }

    private func updateBackdropMask() {
        if tapered, !bounds.isEmpty {
            let frame = CGRect(origin: .zero, size: bounds.size)
            let solid = effect == nil
            // Keep the original solid fallback clear of the photo row even as blur extends into it.
            let inset = solid && solidTaperBottomInset.isFinite ? max(0, solidTaperBottomInset) : 0
            let taper = (start: max(0, 1 - taperedMaterialHeight / frame.height), end: max(0, 1 - inset / frame.height), solid: solid)
            guard mask !== taperedMask || taperedMask.frame != frame || installedTaper != taper else { return }
            taperedMask.frame = frame
            taperedMask.setTaper(start: min(taper.start, taper.end), end: taper.end, solid: solid)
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

/// A passive alpha mask feathers only the material, never the sibling title.
private final class HeaderMaterialMask: UIView {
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

@objc(ComposerGlassViewManager)
final class ComposerGlassViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        ComposerGlassSurfaceView()
    }
}

/// A pass-through host keeps the native action aligned with the trailing edge of React's growing field.
final class ComposerGlassActionView: UIView {
    @objc var busy = false {
        didSet { update() }
    }

    @objc var disabled = false {
        didSet { update() }
    }

    @objc var actionLabel = "" {
        didSet { update() }
    }

    @objc var actionTestID = "" {
        didSet { update() }
    }

    // React Native shares event types across managers; topPress is already a bubbling event.
    @objc var onComposerPress: RCTDirectEventBlock?
    private let button = UIButton(type: .system)
    private let icon = UIImageView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        isAccessibilityElement = false
        button.translatesAutoresizingMaskIntoConstraints = false
        button.backgroundColor = .clear
        addSubview(button)
        icon.translatesAutoresizingMaskIntoConstraints = false
        icon.contentMode = .scaleAspectFit
        icon.tintColor = .label
        icon.isUserInteractionEnabled = false
        icon.isAccessibilityElement = false
        button.addSubview(icon)
        button.tintColor = .label
        // The display canvas is outside UIButton.Configuration's image view, so mirror its state tint.
        button.configurationUpdateHandler = { [weak self] button in
            self?.updateIconTint(for: button)
        }
        NSLayoutConstraint.activate([
            button.trailingAnchor.constraint(equalTo: trailingAnchor),
            button.bottomAnchor.constraint(equalTo: bottomAnchor),
            button.widthAnchor.constraint(equalToConstant: 44),
            button.heightAnchor.constraint(equalToConstant: 44),
            icon.widthAnchor.constraint(equalToConstant: AppSymbolSizing.compactPointSize),
            icon.heightAnchor.constraint(equalToConstant: AppSymbolSizing.compactPointSize),
            icon.centerXAnchor.constraint(equalTo: button.centerXAnchor),
            icon.centerYAnchor.constraint(equalTo: button.centerYAnchor),
        ])
        button.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            // Record only a fixed native delivery boundary; no prompt, label or view identifier.
            if busy, !disabled {
                OrotProviderDiagnostics().report("rag", stage: "stop_native", outcome: "started")
            }
            onComposerPress?([:])
        }, for: .touchUpInside)
        update()
    }

    /// The overlay consumes only button touches, letting other input gestures reach React's text field.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit is UIControl ? hit : nil
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("Created by its view manager")
    }

    private func update() {
        var configuration = UIButton.Configuration.plain()
        configuration.contentInsets = .zero
        configuration.image = nil
        // Keep one uninterrupted field material behind the icon instead of layering a second Glass button.
        icon.image = UIImage(
            systemName: busy ? "stop.fill" : "arrow.up",
            withConfiguration: AppSymbolSizing.configuration(),
        )
        button.configuration = configuration
        button.isEnabled = !disabled
        button.accessibilityLabel = actionLabel
        button.accessibilityIdentifier = actionTestID
        updateIconTint(for: button)
    }

    private func updateIconTint(for button: UIButton) {
        let stateConfiguration = button.configuration?.updated(for: button)
        let baseTint = stateConfiguration?.baseForegroundColor ?? button.tintColor ?? .label
        icon.tintColor = stateConfiguration?.imageColorTransformer?(baseTint) ?? baseTint
    }
}

@objc(ComposerGlassActionViewManager)
final class ComposerGlassActionViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        ComposerGlassActionView()
    }
}
