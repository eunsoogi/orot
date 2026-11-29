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
    }

    enum BoundsState: String { case missing, detached, invalid, collapsed, positive }

    static func observe(_ phase: Phase, window: UIWindow?, scene: UIScene) {
        let root = window?.rootViewController?.viewIfLoaded
        let correctScene = window?.windowScene === scene
        let rootAttached = correctScene && root != nil && root?.window === window
        NSLog("OROT_PROVIDER_DIAGNOSTIC layer=native feature=navigation stage=%@ root=%@ protection=%@ window_bounds=%@ root_bounds=%@",
              phase.rawValue, rootAttached ? "attached" : "detached",
              UIApplication.shared.isProtectedDataAvailable ? "available" : "unavailable",
              boundsState(window?.bounds, attached: correctScene).rawValue,
              boundsState(root?.bounds, attached: rootAttached).rawValue)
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
