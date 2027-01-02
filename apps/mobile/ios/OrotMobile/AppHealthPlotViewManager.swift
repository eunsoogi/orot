import React
import UIKit

/// React owns the lifetime of each native chart; the view owns its hosted plot.
@objc(AppHealthPlotViewManager)
final class AppHealthPlotViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        AppHealthPlotView()
    }
}
