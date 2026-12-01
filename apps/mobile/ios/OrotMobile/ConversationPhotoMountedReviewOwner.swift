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

    /// The positive action comes from this exact native alert, and cannot be
    /// replayed merely by updating the saved React Settings preference.
    static func confirmLocalRetention(
        view: UIView, presenter: UIViewController,
        route: ConversationPhotoSettingsEnrollmentIssuer.ReviewOwner,
        issuer: ConversationPhotoSettingsEnrollmentIssuer,
        target: ConversationPhotoSettingsEnrollmentIssuer.Target,
        seal: ConversationPhotoDeviceSeal,
        readSendActivation: @escaping @MainActor () async -> String?,
        persistApproval: @escaping @MainActor (ConversationPhotoSettingsEnrollmentIssuer.Candidate) async
            -> ConversationPhotoSettingsEnrollmentIssuer.SQLResult,
        complete: @escaping @MainActor (Bool) -> Void,
    ) {
        guard presenter.viewIfLoaded?.window === view.window,
              presenter.presentedViewController == nil,
              let mounted = bind(view: view, route: route),
              let prepared = issuer.prepare(target: target, owner: mounted, kind: .localPhotoRetention)
        else { complete(false); return }
        let alert = UIAlertController(
            title: "보낸 사진을 이 기기에 보관할까요?",
            message: "전송을 마친 사진의 전송용 사본만 이 기기에 보관해요. 사본은 백업에 포함되지 않으며, 해당 대화 메시지를 삭제하면 함께 삭제돼요. 설정에서 언제든 보관 동의를 철회할 수 있어요.",
            preferredStyle: .alert,
        )
        let decision = LocalDecision()
        let finish: @MainActor (Bool) -> Void = { accepted in
            guard decision.finish() else { return }
            issuer.retire(prepared)
            complete(accepted)
        }
        let stop = mounted.observeLoss { [weak alert] in
            alert?.dismiss(animated: false)
            finish(false)
        }
        guard decision.observe(stop), mounted.isCurrent() else { finish(false); return }
        alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in
            MainActor.assumeIsolated { finish(false) }
        })
        alert.addAction(UIAlertAction(title: "보관에 동의", style: .default) { _ in
            Task { @MainActor in
                guard decision.claim(), mounted.isCurrent() else { finish(false); return }
                let result = await issuer.consumeLocalOptIn(
                    prepared, currentSendActivation: readSendActivation, persistLocalApproval: persistApproval,
                )
                guard let result, decision.pending, mounted.isCurrent() else { finish(false); return }
                finish(seal.finalize(result, current: { decision.pending && mounted.isCurrent() }))
            }
        })
        presenter.present(alert, animated: true) { [weak alert, weak presenter] in
            if alert?.presentingViewController !== presenter {
                finish(false)
            }
        }
    }

    private final class LocalDecision {
        var pending = true
        private var claimed = false
        private var stop: (() -> Void)?

        func observe(_ stop: @escaping () -> Void) -> Bool {
            guard pending else { stop(); return false }
            self.stop = stop
            return true
        }

        func claim() -> Bool {
            guard pending, !claimed else { return false }
            claimed = true
            return true
        }

        func finish() -> Bool {
            guard pending else { return false }
            pending = false
            stop?()
            stop = nil
            return true
        }
    }
}
