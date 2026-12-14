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
