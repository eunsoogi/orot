import UIKit

/// Composes the exact native Settings presentation owner with UIKit's protected
/// foreground window. Window/app positivity alone never authorizes a review.
@MainActor
enum ConversationPhotoMountedReviewOwner {
    static func bind(
        view: UIView,
        route: ConversationPhotoSettingsEnrollmentIssuer.ReviewOwner,
        center: NotificationCenter = .default,
    ) -> ConversationPhotoSettingsEnrollmentIssuer.ReviewOwner? {
        guard let window = view.window, let scene = window.windowScene else { return nil }
        let current = { @MainActor [weak view, weak window, weak scene] in
            guard let view, let window, let scene, view.window === window, window.windowScene === scene,
                  window.isKeyWindow, !window.isHidden, window.alpha > 0,
                  scene.activationState == .foregroundActive, UIApplication.shared.applicationState == .active,
                  UIApplication.shared.isProtectedDataAvailable
            else { return false }
            return route.isCurrent()
        }
        guard current() else { return nil }
        return .init(isCurrent: current, observeLoss: { [weak window, weak scene] retire in
            let events = [
                UIApplication.willResignActiveNotification,
                UIApplication.protectedDataWillBecomeUnavailableNotification,
                UIWindow.didResignKeyNotification, UIScene.didDisconnectNotification,
            ]
            let tokens = events.map { event in
                center.addObserver(forName: event, object: nil, queue: .main) { [weak window = window, weak scene = scene] note in
                    MainActor.assumeIsolated {
                        if event == UIWindow.didResignKeyNotification, note.object as? UIWindow !== window {
                            return
                        }
                        if event == UIScene.didDisconnectNotification, note.object as? UIWindowScene !== scene {
                            return
                        }
                        retire()
                    }
                }
            }
            let stopRoute = route.observeLoss(retire)
            return {
                for token in tokens {
                    center.removeObserver(token)
                }
                stopRoute()
            }
        })
    }
}
