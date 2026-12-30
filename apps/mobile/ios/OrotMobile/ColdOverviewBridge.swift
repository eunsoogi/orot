import React
import React_RCTAppDelegate
import UIKit

/// The two places where the startup record meets React Native.
extension ColdOverviewTrace {
    func sceneConnected(window: UIWindow, factory: RCTReactNativeFactory) {
        sceneConnected(root: window) { OrotObserveColdOverviewMounts(factory, $0) }
    }
}

extension OrotProviderDiagnostics {
    /// JavaScript answers as soon as this resolves, which shows when a touch would be answered.
    @objc(awaitFirstDisplay:rejecter:)
    func awaitFirstDisplay(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        ColdOverviewTrace.shared.afterFirstDisplay { resolve(nil) }
    }
}
