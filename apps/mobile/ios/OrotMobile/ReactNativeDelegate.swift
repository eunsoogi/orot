import Foundation
import React
import React_RCTAppDelegate

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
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
