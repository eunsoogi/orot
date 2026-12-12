import React
import UIKit

/// A read-only receipt for the exact presentable scene, not a report or request authorization.
final class DailyReportPresentationReadiness {
    private weak var sampledScene: UIWindowScene?
    private var sampledWindow: UUID?
    private var presentationEpoch = UUID()
    private var exercised = false

    func sample() -> [String: String] {
        exercised = true
        let application = UIApplication.shared
        guard let delegate = application.delegate as? AppDelegate,
              delegate.dailyReportProtectionAllowed, application.isProtectedDataAvailable
        else { return ["status": "denied"] }
        // Scene ownership, not render attachment: UIKit does not promise a root-view attachment notification.
        // Each changing activation, key, and visibility predicate has a matching native observer.
        guard let window = delegate.window, let scene = window.windowScene,
              scene.activationState == .foregroundActive, application.applicationState == .active,
              window.isKeyWindow, !window.isHidden
        else { return ["status": "pending"] }
        guard let lock = delegate.currentEncounterProtectionGeneration(in: application)
        else { return ["status": "denied"] }
        if sampledWindow != delegate.dailyReportWindowGeneration || sampledScene !== scene {
            sampledWindow = delegate.dailyReportWindowGeneration
            sampledScene = scene
            presentationEpoch = UUID()
        }
        return ["status": "ready", "window": presentationEpoch.uuidString.lowercased(), "lock": lock]
    }

    func observe(_ center: NotificationCenter, publish: @escaping (String) -> Void) -> [NSObjectProtocol] {
        let notify: (String) -> Void = { [weak self] kind in
            guard self?.exercised == true else { return }
            publish(kind)
        }
        let wake = "daily-report-scene"
        let retired = "daily-report-scene-retired"
        let suspended = "daily-report-scene-suspended"
        return [
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
                notify(wake)
            },
            center.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { notification in
                guard let scene = notification.object as? UIWindowScene,
                      scene === (UIApplication.shared.delegate as? AppDelegate)?.window?.windowScene
                else { return }
                notify(wake)
            },
            center.addObserver(forName: UIWindow.didBecomeKeyNotification, object: nil, queue: .main) { notification in
                guard let window = notification.object as? UIWindow,
                      window === (UIApplication.shared.delegate as? AppDelegate)?.window
                else { return }
                notify(wake)
            },
            center.addObserver(forName: UIWindow.didBecomeVisibleNotification, object: nil, queue: .main) { notification in
                guard let window = notification.object as? UIWindow,
                      window === (UIApplication.shared.delegate as? AppDelegate)?.window
                else { return }
                notify(wake)
            },
            center.addObserver(forName: UIWindow.didBecomeHiddenNotification, object: nil, queue: .main) { notification in
                guard let window = notification.object as? UIWindow,
                      window === (UIApplication.shared.delegate as? AppDelegate)?.window
                else { return }
                notify(suspended)
            },
            center.addObserver(forName: UIScene.willDeactivateNotification, object: nil, queue: .main) { notification in
                guard let scene = notification.object as? UIWindowScene,
                      scene === (UIApplication.shared.delegate as? AppDelegate)?.window?.windowScene
                else { return }
                notify(suspended)
            },
            center.addObserver(forName: UIWindow.didResignKeyNotification, object: nil, queue: .main) { notification in
                guard let window = notification.object as? UIWindow,
                      window === (UIApplication.shared.delegate as? AppDelegate)?.window
                else { return }
                notify(suspended)
            },
            center.addObserver(forName: UIScene.didDisconnectNotification, object: nil, queue: .main) { [weak self] notification in
                guard let self, let scene = notification.object as? UIWindowScene, scene === sampledScene else { return }
                sampledScene = nil
                presentationEpoch = UUID()
                notify(retired)
            },
            center.addObserver(forName: ConversationNativeSceneOwnership.windowReplaced, object: nil, queue: .main) { _ in
                notify(retired)
            },
        ]
    }
}

extension ConversationExecutionModule {
    @objc(dailyReportPresentationState:rejecter:)
    func dailyReportPresentationState(_ resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        resolve(dailyReportReadiness.sample())
    }
}
