import UIKit

extension NavigationGlassSurfaceView {
    /// Reparents existing controls into a window-coordinate host without changing action identity.
    func updatePresentation() {
        let usesRightRail = layoutMode != "bottom"
        let hasRootTabs = renderedActions.contains(where: \.rootTab)
        let backAction = renderedActions.first { $0.id == "back" }
        let showsBottomBack = !usesRightRail && hasRootTabs && backAction != nil
        NSLayoutConstraint.deactivate(bottomPlacementConstraints + railPlacementConstraints)
        NavigationRailConstraints.configureBottomInsets(bottomPlacementConstraints, isPageDock: isPageDock)
        // Reserve the measured contextual target and normal toolbar gap before the tab material.
        let measuredBackWidth = backAction.flatMap {
            NavigationGlassButton.fixedWidth(for: $0, usesRightRail: false, traits: traitCollection)
        } ?? 48
        bottomPlacementConstraints[0].constant = 16 + (showsBottomBack ? measuredBackWidth + innerActions.spacing : 0)
        bottomPlacementConstraints[3].constant = max(minimumRootBottomHeight, bottomHeight)
        bottomPlacementConstraints[7].constant = max(48, bottomHeight)
        let host = usesRightRail ? windowRailHost.mount(for: self, availableHeight: railAvailableHeight, side: layoutMode, width: portalWidth) ?? self : self
        if rootBar.superview !== host {
            for view in [rootBar, innerActions] {
                host.addSubview(view)
            }
            railPlacementConstraints = NavigationRailConstraints.make(rootBar: rootBar, innerActions: innerActions, host: host)
        }
        if host === self {
            windowRailHost.removeFromSuperview()
        }
        bottomPlacementConstraints.forEach { $0.isActive = !usesRightRail }
        railPlacementConstraints.forEach { $0.isActive = usesRightRail }
        // Mirror the measured lane for left-side multitasking; the legacy inset property is edge-relative.
        railPlacementConstraints[0].constant = layoutMode == "left" ? -max(0, host.bounds.width - NavigationRootGlassBar.exteriorWidth - railRightInset) : -railRightInset
        // Recompute height after composition changes; retain each target and bottom clearance.
        railPlacementConstraints[2].constant = rootBar.railHeight
        // Anchor the root surface to the usable lane bottom, not the screen edge.
        railPlacementConstraints[3].constant = -railBottomInset
        railPlacementConstraints[4].constant = layoutMode == "left" ? railRightInset : 0
        railPlacementConstraints[5].constant = layoutMode == "left" ? -max(0, host.bounds.width - NavigationRootGlassBar.exteriorWidth - railRightInset) : -railRightInset
        railPlacementConstraints[6].constant = contextualRailTop(
            hostHeight: host.bounds.height,
            mountedToWindow: host === windowRailHost,
        )
        railPlacementConstraints[7].constant = -railBottomInset
        rootBar.setVerticalLayout(usesRightRail)
        rootBar.setBottomHeight(max(minimumRootBottomHeight, bottomHeight))
        innerActions.axis = usesRightRail ? .vertical : .horizontal
        innerActions.alignment = usesRightRail ? .fill : .center
        for (id, button) in contextualButtons {
            guard let action = renderedActions.first(where: { $0.id == id }) else { continue }
            NavigationGlassButton.setHeight(bottomHeight, for: action, button: button, usesRightRail: usesRightRail)
            NavigationRailConstraints.updateFixedWidth(for: action, button: button, usesRightRail: usesRightRail, constraints: &contextualButtonFixedWidthConstraints)
        }
        let showsContextualBack = hasRootTabs && backAction != nil
        let ownsShortRun = usesRightRail && scrollRailPlan != nil
        if !ownsShortRun {
            shortRail.removeFromSuperview()
        }
        rootBar.isHidden = ownsShortRun || !hasRootTabs
        innerActions.isHidden = ownsShortRun || (!showsContextualBack && rootBar.isHidden == false)
        if showsContextualBack {
            // Keep root targets above the flexible contextual gap, which overlaps their material.
            host.bringSubviewToFront(rootBar)
        }
        host.setNeedsLayout()
        setNeedsLayout()
    }
}

extension NavigationWindowRailHost {
    /// A full-height window lane can exceed its RNSScreen by one display pixel after UIKit rounds the screen frame.
    static func admittedTarget(_ target: CGRect, in bounds: CGRect, screenScale: CGFloat?) -> CGRect? {
        if bounds.contains(target) {
            return target
        }
        guard let screenScale, screenScale.isFinite, screenScale > 0,
              target.minX >= bounds.minX, target.maxX <= bounds.maxX, target.minY == bounds.minY,
              target.maxY > bounds.maxY, target.maxY <= bounds.maxY + 1 / screenScale
        else {
            return nil
        }
        let clipped = target.intersection(bounds)
        return clipped.isEmpty ? nil : clipped
    }
}

extension NavigationShortRailScrollView {
    func accepts(_ view: UIView) -> Bool {
        !isHidden && (view === self || view.isDescendant(of: self))
    }
}

/// Insets only the drawn bottom material; the bar and UIKit control frames still own input.
final class NavigationCompactBottomMaterial: UIVisualEffectView {
    static let inset: CGFloat = 3

    static func makeEffect() -> UIVisualEffect {
        if #available(iOS 26.0, *) {
            let glass = UIGlassEffect(style: .regular)
            glass.isInteractive = false
            return glass
        }
        return UIBlurEffect(style: .systemMaterial)
    }

    init() {
        super.init(effect: Self.makeEffect())
        isUserInteractionEnabled = false
        layer.cornerCurve = .continuous
        clipsToBounds = true
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func update(in bounds: CGRect) {
        frame = bounds.insetBy(dx: 0, dy: Self.inset)
        layer.cornerRadius = frame.height / 2
    }
}
