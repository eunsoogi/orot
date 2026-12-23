import React
import UIKit

extension NavigationGlassSurfaceView {
    var portalWidth: CGFloat {
        let normal = NavigationRootGlassBar.exteriorWidth + railRightInset
        guard let bounds = window?.bounds,
              let clip = scrollRailPlan?["clip"] as? [String: NSNumber],
              let x = clip["x"]?.doubleValue, let width = clip["width"]?.doubleValue,
              x.isFinite, width.isFinite, width > 0
        else { return normal }
        let measured = layoutMode == "left" ? x + width - bounds.minX : bounds.maxX - x
        return max(normal, measured)
    }

    /// Native fit and React grant are distinct. Recovery must not expose a
    /// UIKit rail while its independently measured escape still owns the action.
    func layoutMeasuredShortRail(in host: UIView?) {
        let installed: Bool
        if let plan = scrollRailPlan, let host, let window, let dispatch = actionDispatcher {
            installed = shortRail.install(
                plan,
                side: layoutMode,
                window: window,
                host: host,
                actions: renderedActions,
                dispatch: dispatch,
            )
        } else {
            installed = false
        }
        let granted = shortRailMountRequest.map {
            ($0["plan"] as? String) == (scrollRailPlan?["identity"] as? String) &&
                ($0["granted"] as? Bool) == true
        } ?? true
        shortRail.isHidden = !installed || !granted
        shortRailMountAuthority.publish(
            window: window,
            request: shortRailMountRequest,
            plan: scrollRailPlan,
            mounted: installed,
            emit: onShortRailMount,
        )
    }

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
        if !ownsShortRun { shortRail.removeFromSuperview() }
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

/// Reports actual mounted portal outcomes once per current request. State is
/// local to the native surface; a detached view cannot authorize an escape.
final class NavigationShortRailMountAuthority {
    private struct Receipt: Equatable {
        let request: String
        let plan: String
        let mounted: Bool
    }

    private var previous: Receipt?
    private var order = 0

    func publish(
        window: UIWindow?,
        request: NSDictionary?,
        plan: NSDictionary?,
        mounted: Bool,
        emit: RCTDirectEventBlock?,
    ) {
        guard window != nil,
              let emit,
              let requestID = request?["request"] as? String,
              let planID = plan?["identity"] as? String,
              request?["plan"] as? String == planID
        else {
            previous = nil
            return
        }
        let receipt = Receipt(request: requestID, plan: planID, mounted: mounted)
        guard receipt != previous else { return }
        previous = receipt
        order += 1
        emit(["request": requestID, "plan": planID, "order": order, "mounted": mounted])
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
