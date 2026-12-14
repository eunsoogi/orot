import Foundation
import React
import React_RCTAppDelegate

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
    func makeApplicationFactory() -> RCTReactNativeFactory {
        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION && os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
            OrotMakeTypedSettingsReactFactory(self)
        #else
            RCTReactNativeFactory(delegate: self)
        #endif
    }

    override func sourceURL(for _: RCTBridge) -> URL? {
        bundleURL()
    }

    override func bundleURL() -> URL? {
        #if OROT_TESTS
            // Native test products embed their own entry, including Debug provider fixtures;
            // a consumer must not depend on a producer's Metro process or rebuild the app.
            Bundle.main.url(forResource: "main", withExtension: "jsbundle")
        #elseif DEBUG
            RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
        #else
            Bundle.main.url(forResource: "main", withExtension: "jsbundle")
        #endif
    }
}
