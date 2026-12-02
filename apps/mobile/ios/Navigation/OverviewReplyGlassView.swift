import React
import UIKit

/// A single passive backdrop keeps the original React reply and scroll hit targets separate.
/// The tail and body share one effect and one mask, with no overlapping glass layers.
final class OverviewReplyGlassView: UIVisualEffectView {
    private let silhouette = OverviewReplySilhouette()
    private let opaquePaint = CAShapeLayer()
    @objc var fallbackFillColor: UIColor = .secondarySystemBackground {
        didSet { updateOpaquePaint() }
    }

    @objc var fallbackBorderColor: UIColor = .separator {
        didSet { updateOpaquePaint() }
    }

    init() {
        super.init(effect: nil)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityElementsHidden = true
        contentView.layer.addSublayer(opaquePaint)
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
                (view: OverviewReplyGlassView, _) in view.updateOpaquePaint()
            }
        }
        updateMaterial()
        NotificationCenter.default.addObserver(self, selector: #selector(updateMaterial),
                                               name: UIAccessibility.reduceTransparencyStatusDidChangeNotification,
                                               object: nil)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("OverviewReplyGlassView is created by its view manager")
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frame = CGRect(origin: .zero, size: bounds.size)
        guard !frame.isEmpty, silhouette.frame != frame || mask == nil else { return }
        // UIKit copies this direct effect-view mask. Reinstall it after a size change.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        silhouette.frame = frame
        silhouette.updatePath()
        mask = silhouette
        opaquePaint.frame = frame
        opaquePaint.path = silhouette.path
        CATransaction.commit()
    }

    @objc private func updateMaterial() {
        if #available(iOS 26.0, *), !UIAccessibility.isReduceTransparencyEnabled {
            let glass = UIGlassEffect(style: .regular)
            glass.isInteractive = false
            // The direct silhouette mask is the only rounding and includes the tail.
            cornerConfiguration = .uniformCorners(radius: .fixed(0))
            opaquePaint.isHidden = true
            effect = glass
        } else {
            effect = nil
            opaquePaint.isHidden = false
            updateOpaquePaint()
        }
        // A material change can rebuild the internal effect views at the same size.
        if mask != nil {
            mask = nil
            mask = silhouette
        }
        setNeedsLayout()
    }

    @available(iOS, introduced: 8.0, deprecated: 17.0)
    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        // The iOS 17 registration already owns these updates when available.
        if #unavailable(iOS 17.0), traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) {
            updateOpaquePaint()
        }
    }

    private func updateOpaquePaint() {
        // Use the same app palette as the React-only fallback; CGColor needs fresh trait resolution.
        opaquePaint.fillColor = fallbackFillColor.resolvedColor(with: traitCollection).cgColor
        opaquePaint.strokeColor = fallbackBorderColor.resolvedColor(with: traitCollection).cgColor
        // The shared silhouette clips the outer half, leaving the same 1pt rim as React.
        opaquePaint.lineWidth = 2
        opaquePaint.lineJoin = .round
    }
}

private final class OverviewReplySilhouette: UIView {
    var path: CGPath? {
        (layer as? CAShapeLayer)?.path
    }

    override class var layerClass: AnyClass {
        CAShapeLayer.self
    }

    func updatePath() {
        let width = bounds.width
        let height = bounds.height
        let top = min(8, height)
        let halfTail = min(7, width / 2)
        let radius = min(22, (height - top) / 2, width / 2 - halfTail)
        let center = width / 2
        let path = UIBezierPath()
        path.move(to: CGPoint(x: radius, y: top))
        path.addLine(to: CGPoint(x: center - halfTail, y: top))
        path.addLine(to: CGPoint(x: center, y: min(1, top)))
        path.addLine(to: CGPoint(x: center + halfTail, y: top))
        path.addLine(to: CGPoint(x: width - radius, y: top))
        path.addQuadCurve(to: CGPoint(x: width, y: top + radius), controlPoint: CGPoint(x: width, y: top))
        path.addLine(to: CGPoint(x: width, y: height - radius))
        path.addQuadCurve(to: CGPoint(x: width - radius, y: height), controlPoint: CGPoint(x: width, y: height))
        path.addLine(to: CGPoint(x: radius, y: height))
        path.addQuadCurve(to: CGPoint(x: 0, y: height - radius), controlPoint: CGPoint(x: 0, y: height))
        path.addLine(to: CGPoint(x: 0, y: top + radius))
        path.addQuadCurve(to: CGPoint(x: radius, y: top), controlPoint: CGPoint(x: 0, y: top))
        path.close()
        let shape = layer as? CAShapeLayer
        shape?.fillColor = UIColor.black.cgColor
        shape?.path = path.cgPath
    }
}

@objc(OverviewReplyGlassViewManager)
final class OverviewReplyGlassViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        OverviewReplyGlassView()
    }
}
