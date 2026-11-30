import React
import UIKit

/// A material-only backing keeps React's text input, focus and actions in their own hierarchy.
/// It never consumes touches or becomes an accessibility element.
final class ComposerGlassSurfaceView: UIVisualEffectView {
    private let maximumCornerRadius: CGFloat?
    private let scheduleMask = UIView()
    private let taperedMask = HeaderMaterialMask()
    private var installedTaper: CGFloat = 0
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
        // Multiline input grows vertically while keeping the same rounded capsule ends.
        layer.cornerRadius = rectangularMaterial || tapered ? 0 : min(maximumCornerRadius ?? bounds.width / 2, bounds.height / 2)
        updateBackdropMask()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    /// Reduced Transparency replaces translucent effects with a dynamic, opaque system surface.
    func updateMaterial(reduceTransparencyEnabled: Bool) {
        // Gallery headings use the regular system blur with a separate contrast
        // scrim. The UIKit mask attenuates both before the sharp grid resumes.
        contentView.backgroundColor = tapered && !reduceTransparencyEnabled
            ? UIColor.systemBackground.withAlphaComponent(0.32)
            : .clear
        guard !reduceTransparencyEnabled else {
            effect = nil
            backgroundColor = .secondarySystemBackground
            updateBackdropMask()
            return
        }

        backgroundColor = .clear
        if tapered {
            effect = UIBlurEffect(style: .systemMaterial)
        } else if rectangularMaterial {
            effect = UIBlurEffect(style: .systemUltraThinMaterial)
        } else if #available(iOS 26.0, *) {
            effect = UIGlassEffect(style: .regular)
        } else {
            effect = UIBlurEffect(style: .systemMaterial)
        }
        updateBackdropMask()
    }

    /// Adjust only the backdrop coverage, not the blur material or the labels above it.
    private func updateBackdropMask() {
        if tapered, !bounds.isEmpty {
            let frame = CGRect(origin: .zero, size: bounds.size)
            let length = min(taperedMaterialHeight, frame.height)
            guard mask !== taperedMask || taperedMask.frame != frame || installedTaper != length else { return }
            taperedMask.frame = frame
            taperedMask.setTaper(start: 1 - length / frame.height)
            installedTaper = length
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

    func setTaper(start: CGFloat) {
        guard let gradient = layer as? CAGradientLayer else { return }
        let fade = 1 - start
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradient.startPoint = CGPoint(x: 0.5, y: 0)
        gradient.endPoint = CGPoint(x: 0.5, y: 1)
        gradient.colors = [1.0, 1.0, 0.74, 0.29, 0.08, 0].map { UIColor.black.withAlphaComponent($0).cgColor }
        gradient.locations = [0, Double(start), Double(start + fade * 0.2), Double(start + fade * 0.5), Double(start + fade * 0.8), 1]
            .map { NSNumber(value: $0) }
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
        // Keep the action at 44pt while anchoring it to the bottom-right of the multiline field.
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

    /// Uses UIKit's state-updated foreground color for the custom constrained symbol view.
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
