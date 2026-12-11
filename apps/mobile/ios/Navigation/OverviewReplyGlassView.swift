import React
import SwiftUI
import UIKit

/// A single passive backdrop keeps the original React reply and scroll hit targets separate.
/// The tail and body share the same silhouette for glass, clipping, and the opaque fallback.
final class OverviewReplyGlassView: UIView {
    private var glassView: UIView?
    private let opaquePaint = CAShapeLayer()
    @objc var fallbackFillColor: UIColor = .secondarySystemBackground {
        didSet { updateOpaquePaint() }
    }

    @objc var fallbackBorderColor: UIColor = .separator {
        didSet { updateOpaquePaint() }
    }

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityElementsHidden = true
        layer.addSublayer(opaquePaint)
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
        glassView?.frame = frame
        guard opaquePaint.frame != frame || opaquePaint.path == nil else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        opaquePaint.frame = frame
        opaquePaint.path = OverviewReplySilhouette.path(in: frame).cgPath
        CATransaction.commit()
    }

    @objc private func updateMaterial() {
        if #available(iOS 26.0, *), !UIAccessibility.isReduceTransparencyEnabled {
            if glassView == nil {
                let hosted = UIHostingConfiguration {
                    Color.clear
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .glassEffect(.regular, in: OverviewReplySilhouette())
                        // Trim the native material's exterior shadow, not the silhouette or its interior contrast.
                        .clipShape(OverviewReplySilhouette())
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
                .margins(.all, 0)
                .makeContentView()
                hosted.backgroundColor = .clear
                hosted.isUserInteractionEnabled = false
                hosted.accessibilityElementsHidden = true
                addSubview(hosted)
                glassView = hosted
            }
            opaquePaint.isHidden = true
        } else {
            glassView?.removeFromSuperview()
            glassView = nil
            opaquePaint.isHidden = false
            updateOpaquePaint()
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
        opaquePaint.lineWidth = 1
        opaquePaint.lineJoin = .round
    }
}

private struct OverviewReplySilhouette: Shape {
    func path(in rect: CGRect) -> Path {
        Self.path(in: rect)
    }

    static func path(in rect: CGRect) -> Path {
        let width = rect.width
        let height = rect.height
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
        return Path(path.cgPath).offsetBy(dx: rect.minX, dy: rect.minY)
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
