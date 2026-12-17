import React
import UIKit

extension NavigationGlassSurfaceView {
    /// The React surface owns portal admission; the control parent owns frame publication.
    /// A warm overlay change must wake both when the existing portal is outside the new host.
    func invalidateOverlayGeometry() {
        if layoutMode != "bottom" {
            setNeedsLayout()
        }
        (rootBar.isHidden ? innerActions as UIView : rootBar).superview?.setNeedsLayout()
    }

    /// Pins only an admitted window-owned right Back, keeping the old insets for local and left renderers.
    func contextualRailTop(hostHeight: CGFloat, mountedToWindow: Bool) -> CGFloat {
        let hasBack = renderedActions.contains { $0.id == "back" }
        let hasRootTabs = renderedActions.contains(where: \.rootTab)
        let end = hostHeight - railBottomInset
        if layoutMode == "right", !isPageDock, hasBack, mountedToWindow,
           rightBackFit(hostHeight: hostHeight) == "pinned"
        {
            return railBackTopInset
        }
        // Without the right-window contract, keep Back above existing bottom-anchored root tabs.
        return layoutMode != "bottom" && hasRootTabs && hasBack
            ? end - rootBar.railHeight - NavigationRootGlassBar.contextualBackGroupHeight
            : railTopInset
    }

    private func rightBackFit(hostHeight: CGFloat) -> String {
        guard railBackTopInset.isFinite, railBackTopInset >= 0 else { return "missing-top" }
        // Non-root controls share a flexible spacer after Back, preserving their bottom anchor.
        let required = renderedActions.contains(where: \.rootTab)
            ? rootBar.railHeight + NavigationRootGlassBar.contextualBackGroupHeight
            : CGFloat(renderedActions.count) * (48 + innerActions.spacing)
        return railBackTopInset + required <= hostHeight - railBottomInset ? "pinned" : "insufficient-fit"
    }

    /// Observe only a committed, visible Back target. A right-placement calculation alone
    /// cannot distinguish a real bottom host from a native portal or frame failure.
    func visibleBackPlacement(from parent: UIView) -> String? {
        guard !isPageDock, let window, NavigationSurfaceGeometry.isVisible(self),
              renderedActions.contains(where: { $0.id == "back" }),
              innerActions.superview === parent, let button = contextualButtons["back"],
              button.window === window, button.isDescendant(of: innerActions),
              NavigationSurfaceGeometry.isVisible(button), !button.bounds.isEmpty
        else { return nil }
        let frame = button.convert(button.bounds, to: window)
        guard window.bounds.intersects(frame) else { return nil }
        if layoutMode == "bottom" {
            return "bottom-layout"
        }
        guard layoutMode == "right" else { return nil }
        guard parent is NavigationWindowRailHost else { return "local-host" }
        let fit = rightBackFit(hostHeight: parent.bounds.height)
        if fit == "pinned" {
            let intended = parent.convert(CGPoint(x: 0, y: railBackTopInset), to: window).y
            guard abs(frame.minY - intended) <= 1 else { return "pinned-frame-mismatch" }
        }
        return fit
    }
    /// Emit only distinct fixed categories on the normal explicit local diagnostic launch.
    private func observeContextualBackResolution(_ resolution: String?) {
        guard ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS"),
              resolution != lastContextualBackResolution
        else { return }
        lastContextualBackResolution = resolution
        if let resolution {
            NSLog("OROT_NAVIGATION_RIGHT_BACK resolution=%@", resolution)
        }
    }
    /// Invalidate both native labels and exported metrics when the system text size changes.
    func observeNavigationTextSize() {
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: NavigationGlassSurfaceView, _: UITraitCollection) in
                view.navigationTextSizeChanged()
            }
        } else {
            NotificationCenter.default.addObserver(self, selector: #selector(navigationTextSizeChanged), name: UIContentSizeCategory.didChangeNotification, object: nil)
        }
    }

    @objc func navigationTextSizeChanged() {
        guard !renderedActions.isEmpty else { return }
        lastPageMetricsKey = ""
        render(renderedActions)
        setNeedsLayout()
    }

    /// The mounted host owns measurement, including layout changes outside the React surface.
    func publishNavigationGeometry(from parent: UIView) {
        let controls: UIView = rootBar.isHidden ? innerActions : rootBar
        guard !isPageDock, controls.superview === parent else { return }
        NavigationSurfaceGeometry.publish(controls, side: layoutMode, actions: renderedActions) {
            // Read after the actual parent laid out the controls; report no geometry or identity.
            if ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS") {
                observeContextualBackResolution(visibleBackPlacement(from: parent))
            }
        }
    }

    var minimumRootBottomHeight: CGFloat {
        renderedActions.contains { $0.rootTab && $0.showsTitleWithSystemImage } ? 60 : 52
    }

    /// Finish on the actual parent so portal-mounted controls publish their newly rendered frame.
    func finishRendering() {
        rootBar.setBottomHeight(max(minimumRootBottomHeight, bottomHeight))
        let controls: UIView = rootBar.isHidden ? innerActions : rootBar
        guard let parent = controls.superview else { return }
        parent.setNeedsLayout()
        parent.layoutIfNeeded()
    }
}

@objc(NavigationGlassViewManager)
final class NavigationGlassViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        NavigationGlassSurfaceView()
    }
}

extension NavigationGlassSurfaceView {
    /// Revalidate the current mounted window before forwarding a rail button.
    @MainActor func dispatchOwnedRailAction(_ id: String) {
        var event = ["id": id]
        if let dispatchRailAuthority {
            guard !dispatchRailAuthority.hasPrefix("inert:"), let window,
                  NavigationSurfaceGeometry.matchesAttachedRail(dispatchRailAuthority, side: layoutMode, in: window)
            else { return }
            event["railAuthority"] = dispatchRailAuthority
        }
        onAction?(event)
    }
}
enum NavigationSurfaceGeometry {
    @MainActor private final class MountedFrame: NSObject {
        weak var source: UIView?
        let bounds: CGRect
        let insets: UIEdgeInsets
        let side: String
        let frame: CGRect
        let receipt = UUID().uuidString
        init(window: UIWindow, source: UIView, side: String, frame: CGRect) {
            self.source = source
            bounds = window.bounds
            insets = window.safeAreaInsets
            self.side = side
            self.frame = frame
        }
    }
    @MainActor private static let mountedFrames = NSMapTable<UIWindow, MountedFrame>.weakToStrongObjects()

    /// A newly attached modal sensor can replay the same UIWindow's last mounted navigation frame.
    @MainActor static func mountedFrame(in window: UIWindow, dockedKeyboard: CGRect? = nil) -> (side: String, frame: CGRect)? {
        guard let mounted = mountedFrames.object(forKey: window), let source = mounted.source,
              mounted.bounds == window.bounds else { return nil }
        // Retain the ordinary exact proof, including the detached presenting view.
        // Only a live, unchanged side axis can survive a keyboard-only vertical-inset change.
        if let sourceWindow = source.window {
            guard sourceWindow === window, source.convert(source.bounds, to: window) == mounted.frame
            else { return nil }
        }
        if mounted.insets != window.safeAreaInsets {
            let insets = window.safeAreaInsets
            guard source.window === window,
                  mounted.side == "left" || mounted.side == "right",
                  mounted.insets.left == insets.left, mounted.insets.right == insets.right,
                  let keyboard = dockedKeyboard, !keyboard.isEmpty,
                  window.bounds.intersects(keyboard), window.bounds.contains(mounted.frame),
                  keyboard.maxX <= mounted.frame.minX || keyboard.minX >= mounted.frame.maxX
            else { return nil }
        }
        return (mounted.side, mounted.frame)
    }

    /// Detached or geometrically changed rail sources cannot grant dispatch authority.
    @MainActor static func matchesAttachedRail(_ authority: String, side: String, in window: UIWindow) -> Bool {
        mountedFrames.object(forKey: window)?.side == side && attachedRailReceipt(in: window) == authority
    }
    @MainActor static func attachedRailReceipt(in window: UIWindow) -> String? {
        guard let mounted = mountedFrames.object(forKey: window),
              let source = mounted.source, source.window === window, isVisible(source),
              mounted.side == "left" || mounted.side == "right",
              mounted.bounds == window.bounds, mounted.insets == window.safeAreaInsets,
              source.convert(source.bounds, to: window) == mounted.frame,
              window.bounds.contains(mounted.frame)
        else { return nil }
        return mounted.receipt
    }
    static func isVisible(_ view: UIView) -> Bool {
        var ancestor: UIView? = view
        while let current = ancestor {
            guard !current.isHidden, current.alpha > 0.01 else { return false }
            ancestor = current.superview
        }
        return true
    }

    @MainActor static func publish(_ view: UIView, side: String, actions: [NavigationActionDescriptor], committed: () -> Void) {
        #if OROT_TESTS
            // Record requests separately so a missing callback differs from a guarded-out publication.
            TestLifecycleObservation.record("navigation-frame-publication-request", fields: ["side": side, "attached": view.window != nil, "hidden": view.isHidden])
        #endif
        // Primary-only bottom actions do not replace the side navigation's measured frame.
        guard actions.contains(where: { $0.rootTab || $0.id == "back" || $0.id == "home" }) else { return }
        guard isVisible(view) else { return }
        view.layoutIfNeeded()
        guard !view.isHidden, let window = view.window, !view.bounds.isEmpty else { return }
        let frame = view.convert(view.bounds, to: window)
        if let existing = mountedFrames.object(forKey: window),
           existing.source === view, existing.side == side, existing.frame == frame,
           existing.bounds == window.bounds, existing.insets == window.safeAreaInsets
        {
            committed()
            return
        }
        mountedFrames.setObject(MountedFrame(window: window, source: view, side: side, frame: frame), forKey: window)
        committed()
        #if OROT_TESTS
            TestLifecycleObservation.record("navigation-frame-published", fields: ["side": side, "frame": ["x": Double(frame.minX), "y": Double(frame.minY), "width": Double(frame.width), "height": Double(frame.height)]])
        #endif
        NotificationCenter.default.post(name: Notification.Name("OrotNavigationSurfaceGeometryDidChange"),
                                        object: view, userInfo: ["side": side, "frame": [
                                            "x": Double(frame.minX), "y": Double(frame.minY),
                                            "width": Double(frame.width), "height": Double(frame.height),
                                        ]])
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
