#if OROT_TESTS
    import UIKit

    /// Read only the synthetic modal's fixed targets, including decoration intentionally hidden from VoiceOver.
    enum LiveVoiceGeometryObservation {
        @MainActor static func snapshot() -> [String: Any] {
            let windows = UIApplication.shared.connectedScenes
                .compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
                .filter { $0.isKeyWindow && !$0.isHidden && $0.alpha > 0.01 }
            // Preserve the first failed lookup so a mounted AX element is not mistaken for a native view receipt.
            guard windows.count == 1, let window = windows.first else {
                return ["status": "key-window-unavailable", "matchCount": windows.count]
            }
            guard let windowViews = descendants(of: window) else {
                return ["status": "window-traversal-limit"]
            }
            let surfaces = matching("voice-call-screen", in: windowViews)
            guard surfaces.count == 1, let surface = surfaces.first else {
                return ["status": "surface-unavailable", "matchCount": surfaces.count]
            }
            guard let views = descendants(of: surface) else {
                return ["status": "surface-traversal-limit"]
            }
            let identities = matching("voice-call-identity", in: views)
            guard identities.count == 1, let identity = identities.first else {
                return ["status": "identity-unavailable", "matchCount": identities.count]
            }

            // The painted avatar disc is the square child of the saved identity.
            // Its name is independently queried through XCTest accessibility.
            let avatars = identity.subviews.filter {
                abs($0.bounds.width - $0.bounds.height) < 0.5 && $0.bounds.width >= 64
            }
            guard avatars.count == 1, let avatar = avatars.first else {
                return ["status": "avatar-unavailable"]
            }
            let bubble = views.filter { $0.accessibilityIdentifier == "rag-conversation-activity-bubble" }
            let waveform = views.filter { $0.accessibilityIdentifier == "voice-activity-waveform" }
            func target(_ view: UIView) -> [String: Any] {
                let frame = UIAccessibility.convertToScreenCoordinates(view.bounds, in: view)
                var visible = (view === window || view.window === window) && !frame.isEmpty
                    && window.bounds.insetBy(dx: -0.5, dy: -0.5).contains(view.convert(view.bounds, to: window))
                var ancestor: UIView? = view
                while let current = ancestor {
                    visible = visible && !current.isHidden && current.alpha > 0.01
                    if current.clipsToBounds {
                        // A fraction of a point can arise from native pixel rounding.
                        visible = visible && current.bounds.insetBy(dx: -0.5, dy: -0.5).contains(view.convert(view.bounds, to: current))
                    }
                    if current === window {
                        break
                    }
                    ancestor = current.superview
                }
                return ["frame": NavigationGeometryTestObservation.finiteRect(frame), "visible": visible && ancestor === window]
            }
            return [
                "status": "available",
                "window": target(window),
                "surface": target(surface),
                "avatar": target(avatar),
                "bubble": bubble.map(target),
                "waveform": waveform.map(target),
            ]
        }

        /// Fail closed if the opted-in fixture unexpectedly mounts an ambiguous or oversized hierarchy.
        private static func descendants(of root: UIView) -> [UIView]? {
            var pending = root.subviews
            var views: [UIView] = []
            while views.count < 2048, let view = pending.popLast() {
                views.append(view)
                pending.append(contentsOf: view.subviews)
            }
            return pending.isEmpty ? views : nil
        }

        private static func matching(_ identifier: String, in views: [UIView]) -> [UIView] {
            views.filter { $0.accessibilityIdentifier == identifier }
        }
    }
#endif
