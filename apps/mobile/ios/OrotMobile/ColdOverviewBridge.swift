import React
import UIKit

/// The two places where the startup record meets React Native.
extension ColdOverviewTrace {
    func sceneConnected(window: UIWindow) {
        sceneConnected(root: window) { [weak window] work in
            guard let window else { return nil }
            return OrotObserveColdOverviewMounts(window, work)
        }
    }

    func sceneLeft(window: UIWindow?) {
        leftForeground(root: window)
    }
}

extension OrotProviderDiagnostics {
    /// JavaScript answers as soon as this resolves, which shows when a touch would be answered.
    @objc(awaitFirstDisplay:rejecter:)
    func awaitFirstDisplay(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        ColdOverviewTrace.shared.afterFirstDisplay { resolve(nil) }
    }

    /// Unmounts the non-drawing Fabric marker as soon as native observation ends.
    @objc(awaitColdOverviewEnd:rejecter:)
    func awaitColdOverviewEnd(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        ColdOverviewTrace.shared.afterObservationEnds { resolve(nil) }
    }
}
