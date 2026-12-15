#if OROT_LITERT_TYPED_PRODUCT_ADMISSION || OROT_LITERT_PRODUCT_SETUP || (OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
    import React
    import React_RCTAppDelegate
    import UIKit

    /// View mounting exposes neither a React command nor an approval result.
    @objc(LocalMedGemmaSettingsControlManager)
    final class LocalMedGemmaSettingsControlManager: RCTViewManager, RCTInvalidating {
        private let ownership = LocalMedGemmaSettingsRetirement.shared
        private let settingsBridge = LocalMedGemmaSettingsRetirement.shared.makeBridge()

        override static func requiresMainQueueSetup() -> Bool {
            true
        }

        override func view() -> UIView! {
            MainActor.assumeIsolated { LocalMedGemmaSettingsControl(bridge: settingsBridge) }
        }

        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
            @objc(currentSettingsReactFactory)
            @MainActor
            static func currentSettingsReactFactory() -> RCTReactNativeFactory? {
                (UIApplication.shared.delegate as? AppDelegate)?.reactNativeFactory
            }

            @objc(makeProtectedSettingsContent)
            @MainActor
            static func makeProtectedSettingsContent() -> UIView {
                LocalMedGemmaSettingsControl(bridge: LocalMedGemmaSettingsRetirement.shared.makeBridge())
            }
        #endif

        func invalidate() {
            ownership.retire(settingsBridge)
        }
    }
#endif

#if (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
    @MainActor
    extension ConversationExecutionModule {
        private func withPreparedOrdinarySettingsChoice(
            _ finish: @escaping @MainActor (UIWindow, LocalMedGemmaOrdinarySceneSelection, UUID) -> Void,
            unavailable: @escaping @MainActor () -> Void,
        ) {
            guard let (window, owner) = ordinarySceneSelection(),
                  LocalMedGemmaOrdinarySceneSelection.current(in: window) === owner,
                  let settingsCurrent = LocalMedGemmaStandardSettingsHost.capture(in: window),
                  settingsCurrent()
            else { unavailable(); return }
            let revision = owner.choiceRevision
            Task { @MainActor [weak self, weak window, weak owner] in
                let ready = await Task.detached(priority: .utility) {
                    LocalMedGemmaOrdinaryRuntime.ordinaryLinkageVerified && OrotLocalMedGemmaHasPreparedIdentity()
                }.value
                guard ready, let self, let window, let owner,
                      let (currentWindow, currentOwner) = ordinarySceneSelection(),
                      currentWindow === window, currentOwner === owner,
                      LocalMedGemmaOrdinarySceneSelection.current(in: window) === owner,
                      owner.choiceRevision == revision,
                      settingsCurrent()
                else { unavailable(); return }
                finish(window, owner, revision)
            }
        }

        @objc(isPreparedOrdinaryLocalModel:rejecter:)
        func isPreparedOrdinaryLocalModel(_ resolve: @escaping RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
            withPreparedOrdinarySettingsChoice {
                _, _, _ in resolve(true)
            } unavailable: {
                resolve(false)
            }
        }

        @objc(selectPreparedOrdinaryLocalModel:rejecter:)
        func selectPreparedOrdinaryLocalModel(_ resolve: @escaping RCTPromiseResolveBlock, reject _: RCTPromiseRejectBlock) {
            withPreparedOrdinarySettingsChoice { window, owner, revision in
                if case .committed = owner.commitExplicitChoice(in: window, expectedRevision: revision) {
                    resolve(true)
                } else {
                    resolve(false)
                }
            } unavailable: {
                resolve(false)
            }
        }
    }
#endif

import UIKit

@MainActor
enum LocalMedGemmaStandardSettingsHost {
    private weak static var active: LocalMedGemmaSettingsControl?
    private static var generation = UUID()

    static func mount(_ host: LocalMedGemmaSettingsControl) {
        generation = UUID()
        active = host
    }

    static func retire(_ host: LocalMedGemmaSettingsControl) {
        guard active === host else { return }
        generation = UUID()
        active = nil
        announce()
    }

    static func changed(_ host: LocalMedGemmaSettingsControl) {
        guard active === host else { return }
        generation = UUID()
        announce()
    }

    static func capture(in window: UIWindow) -> (@MainActor () -> Bool)? {
        guard let host = active, host.window === window, host.preparedForStandardChoice
        else { return nil }
        let observed = generation
        return { [weak host, weak window] in
            guard let host, let window, host.window === window,
                  host === active, generation == observed, host.preparedForStandardChoice,
                  UIApplication.shared.isProtectedDataAvailable,
                  window.isKeyWindow, window.windowScene?.activationState == .foregroundActive
            else { return false }
            return true
        }
    }

    private static func announce() {
        NotificationCenter.default.post(name: .orotLocalMedGemmaPreparationChanged, object: nil)
    }
}

@MainActor
final class LocalMedGemmaSettingsReview {
    struct Context {
        let id: UUID
        let intent: SetupIntent
        let anchor: WindowPresentationAnchor
        let scene: UIWindowScene
        let root: UIViewController
        let sheet: LocalMedGemmaReviewSheetHandle?
        let binding: LocalMedGemmaSettingsRetirement.Binding
        let deadline: TimeInterval
    }

    let context: Context
    var presented = false
    let schedule = LocalMedGemmaReviewSchedule()

    init(_ context: Context) {
        self.context = context
    }
}

extension Notification.Name {
    static let orotLocalMedGemmaPreparationChanged = Notification.Name("OrotLocalMedGemmaPreparationChanged")
}

func observeLocalMedGemmaPreparation(_ changed: @escaping @Sendable () -> Void) -> NSObjectProtocol {
    NotificationCenter.default.addObserver(forName: .orotLocalMedGemmaPreparationChanged, object: nil, queue: .main) { _ in
        changed()
    }
}
