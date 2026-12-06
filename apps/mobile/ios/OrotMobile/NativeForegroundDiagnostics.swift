import UIKit

/// The native sample cannot identify iOS snapshots or verify actual compositor output.
@MainActor
enum NativeForegroundDiagnostics {
    enum Event: String { case installed, localized, released, foreground }

    enum CoverState: String {
        case absent
        case attachedNotShown = "attached_not_shown"
        case shownInWindow = "shown_in_window"
        case shownInOwner = "shown_in_owner"
    }

    static let enabled = ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS")

    enum Phase: String {
        case active = "scene_active"
        case nextMainTurn = "scene_active_next_main_turn"
        case later = "scene_active_later"
        /// Samples taken just before iOS can capture the app switcher snapshot.
        /// They report window, root and React surface state only, never content.
        case resigning = "scene_will_resign_active"
        case background = "scene_did_enter_background"
    }

    enum BoundsState: String { case missing, detached, invalid, collapsed, positive }

    enum VisibilityState: String { case missing, hidden, transparent, shown }

    enum SkipReason: String {
        case inactiveOrReplaced = "inactive_or_replaced"
        case missingOrReplaced = "missing_or_replaced"
    }

    static func skipped(_ phase: Phase, reason: SkipReason) {
        NSLog("OROT_PROVIDER_DIAGNOSTIC layer=native feature=navigation stage=%@ skipped=%@", phase.rawValue, reason.rawValue)
    }

    static func observe(_ phase: Phase, window: UIWindow?, scene: UIScene) {
        let root = window?.rootViewController?.viewIfLoaded
        let correctScene = window?.windowScene === scene
        let rootAttached = correctScene && root != nil && root?.window === window
        NSLog("OROT_PROVIDER_DIAGNOSTIC layer=native feature=navigation stage=%@ root=%@ protection=%@ window_bounds=%@ root_bounds=%@",
              phase.rawValue, rootAttached ? "attached" : "detached",
              UIApplication.shared.isProtectedDataAvailable ? "available" : "unavailable",
              boundsState(window?.bounds, attached: correctScene).rawValue,
              boundsState(root?.bounds, attached: rootAttached).rawValue)
        if let window, correctScene {
            observeHostLayers(phase, window: window, root: rootAttached ? root : nil)
        }
    }

    /// RN 0.87.1 mounts RCTSurfaceView directly under its proxy hosting root.
    /// Do not inspect other descendants or load an unattached controller's view.
    private static func observeHostLayers(_ phase: Phase, window: UIWindow, root: UIView?) {
        let surfaceType: AnyClass? = NSClassFromString("RCTSurfaceView")
        let surfaces = root?.subviews.filter { view in
            view.window === window && surfaceType.map { view.isKind(of: $0) } == true
        } ?? []
        let surface = surfaces.count == 1 ? surfaces.first : nil
        let surfaceStatus = switch (surfaceType, surfaces.count) {
        case (nil, _): "unresolved"
        case (_, 0): "missing"
        case (_, 1): "attached"
        default: "ambiguous"
        }
        NSLog("OROT_PROVIDER_DIAGNOSTIC layer=native feature=navigation stage=scene_layers sample=%@ key_window=%@ surface=%@ surface_bounds=%@ window_model=%@ root_model=%@ surface_model=%@ window_presentation=%@ root_presentation=%@ surface_presentation=%@",
              phase.rawValue, window.isKeyWindow ? "yes" : "no", surfaceStatus,
              boundsState(surface?.bounds, attached: surface != nil).rawValue,
              modelVisibility(window).rawValue, modelVisibility(root).rawValue, modelVisibility(surface).rawValue,
              visibility(window.layer.presentation()).rawValue,
              visibility(root?.layer.presentation()).rawValue,
              visibility(surface?.layer.presentation()).rawValue)
    }

    static func modelVisibility(_ view: UIView?) -> VisibilityState {
        guard let view else { return .missing }
        if view.isHidden || view.layer.isHidden {
            return .hidden
        }
        guard view.alpha.isFinite, view.alpha > 0 else { return .transparent }
        return visibility(view.layer)
    }

    /// Model and presentation-layer flags are not pixels; animations may not have a presentation layer yet.
    static func visibility(_ layer: CALayer?) -> VisibilityState {
        guard let layer else { return .missing }
        if layer.isHidden {
            return .hidden
        }
        return layer.opacity.isFinite && layer.opacity > 0 ? .shown : .transparent
    }

    /// Attachment is independent of the view having usable UIKit bounds.
    static func boundsState(_ bounds: CGRect?, attached: Bool) -> BoundsState {
        guard let bounds else { return .missing }
        guard attached else { return .detached }
        guard bounds.size.width.isFinite, bounds.size.height.isFinite else { return .invalid }
        return bounds.size.width > 0 && bounds.size.height > 0 ? .positive : .collapsed
    }

    static func cover(_ event: Event, localOnly: Bool, state: CoverState) {
        NSLog("OROT_PROVIDER_DIAGNOSTIC layer=native feature=navigation stage=privacy_cover event=%@ scope=%@ state=%@",
              event.rawValue, localOnly ? "local" : "window_capable", state.rawValue)
    }

    static func isAttachedAndShown(_ view: UIView, in window: UIWindow) -> Bool {
        guard view.window === window else { return false }
        var current: UIView? = view
        while let node = current {
            guard !node.isHidden, node.alpha > 0, !node.bounds.isEmpty else { return false }
            if node === window {
                return true
            }
            current = node.superview
        }
        return false
    }
}
