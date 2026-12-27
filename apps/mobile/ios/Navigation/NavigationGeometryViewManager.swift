import React

@objc(NavigationGeometryViewManager)
final class NavigationGeometryViewManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        NavigationGeometryView(frame: .zero)
    }
}
