import Foundation
import React
import UIKit

/// Captured synchronously on the main queue. A bridge callback may be
/// delivered later, but its scene phase can never be restamped on delivery.
@MainActor
private final class OverviewChartForegroundClock: NSObject {
    static let shared = OverviewChartForegroundClock()
    private weak var window: UIWindow?
    private weak var scene: UIWindowScene?
    private var windowGeneration = UUID()
    private var activeEpoch: UInt32 = 0
    private var countedActive = false

    override init() {
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(activated), name: UIScene.didActivateNotification, object: nil)
        center.addObserver(self, selector: #selector(away), name: UIScene.willDeactivateNotification, object: nil)
        center.addObserver(self, selector: #selector(away), name: UIScene.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(detached), name: UIScene.didDisconnectNotification, object: nil)
        center.addObserver(self, selector: #selector(windowReplaced), name: ConversationNativeSceneOwnership.windowReplaced, object: nil)
    }

    @objc private func activated(_ notification: Notification) {
        guard let scene, notification.object as? UIWindowScene === scene, !countedActive,
              activeEpoch < UInt32.max
        else { return }
        activeEpoch += 1
        countedActive = true
    }

    @objc private func away(_ notification: Notification) {
        guard let scene, notification.object as? UIWindowScene === scene else { return }
        countedActive = false
    }

    @objc private func detached(_ notification: Notification) {
        guard let scene, notification.object as? UIWindowScene === scene else { return }
        reset()
    }

    @objc private func windowReplaced(_ notification: Notification) {
        guard let window, notification.object as? UIWindow === window else { return }
        reset()
    }

    private func reset() {
        window = nil
        scene = nil
        windowGeneration = UUID()
        activeEpoch = 0
        countedActive = false
    }

    func hasReachedActivation(window: UIWindow, scene: UIWindowScene) -> Bool {
        self.window !== window || self.scene !== scene || countedActive
    }

    func sample(_ application: UIApplication) -> [String: Any]? {
        guard let delegate = application.delegate as? AppDelegate,
              let lock = delegate.currentEncounterProtectionGeneration(in: application),
              let window = delegate.window,
              let scene = window.windowScene,
              scene.activationState == .foregroundActive,
              !window.isHidden,
              window.rootViewController?.viewIfLoaded?.window === window
        else { return nil }
        if self.window !== window || self.scene !== scene {
            reset()
            self.window = window
            self.scene = scene
            activeEpoch = 1
            countedActive = true
        }
        // After willDeactivate, only the actual didActivate event starts a phase.
        guard countedActive else { return nil }
        return ["lock": lock, "window": windowGeneration.uuidString.lowercased(), "active": activeEpoch]
    }
}

extension ConversationExecutionModule {
    @MainActor
    @objc(overviewSceneReadiness:rejecter:)
    func overviewSceneReadiness(_ resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        let application = UIApplication.shared
        guard application.isProtectedDataAvailable,
              let delegate = application.delegate as? AppDelegate,
              let window = delegate.window,
              let scene = window.windowScene,
              !window.isHidden,
              window.rootViewController?.viewIfLoaded?.window === window
        else { resolve("denied"); return }
        guard application.applicationState == .active, scene.activationState == .foregroundActive,
              OverviewChartForegroundClock.shared.hasReachedActivation(window: window, scene: scene)
        else { resolve("pending"); return }
        resolve(delegate.currentEncounterProtectionGeneration(in: application) == nil ? "denied" : "ready")
    }

    @MainActor
    @objc(overviewChartForegroundStamp:rejecter:)
    func overviewChartForegroundStamp(_ resolve: RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
        let sample = OverviewChartForegroundClock.shared.sample(.shared)
        resolve(sample as Any? ?? NSNull())
    }
}

/// Native readiness notifications are wakes or retirements, never affirmative proof.
func observeOverviewNativeScene(
    _ center: NotificationCenter,
    publish: @escaping (String) -> Void,
) -> [NSObjectProtocol] {
    let app = center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
        publish("overview-scene")
    }
    let scene = center.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { _ in
        publish("overview-scene")
    }
    let replaced = center.addObserver(forName: ConversationNativeSceneOwnership.windowReplaced, object: nil, queue: .main) { _ in
        publish("overview-scene-retired")
    }
    let detached = center.addObserver(forName: UIScene.didDisconnectNotification, object: nil, queue: .main) { notification in
        guard let disconnectedScene = notification.object as? UIWindowScene,
              let delegate = UIApplication.shared.delegate as? AppDelegate
        else { return }
        if delegate.window?.windowScene == nil || delegate.window?.windowScene === disconnectedScene {
            publish("overview-scene-retired")
        }
    }
    return [app, scene, replaced, detached]
}
