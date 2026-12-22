import UIKit

/// Tells the geometry sensor whether a system sheet, such as the share sheet, covers its window.
/// UIKit may report other status and camera regions for the covered page until the sheet is gone.
@MainActor
final class NavigationSystemSheetObservation {
    /// Runs on a later main-loop turn, after UIKit removed the sheet from the window.
    var ended: (() -> Void)?
    private weak var marker: ContainerMarker?

    /// True from the start of the presentation transition until UIKit removes its container view,
    /// so an interactive dismissal that is cancelled still counts as presented.
    func isPresented(in window: UIWindow) -> Bool {
        guard let container = Self.container(in: window) else { return false }
        if marker?.superview !== container {
            marker?.detached = nil
            marker?.removeFromSuperview()
            let next = ContainerMarker(frame: .zero)
            next.detached = { [weak self] in self?.ended?() }
            next.isUserInteractionEnabled = false
            next.accessibilityElementsHidden = true
            container.insertSubview(next, at: 0)
            marker = next
        }
        return true
    }

    /// React Native modals are pages of this app with their own controls, so only controllers
    /// that Apple frameworks provide count as system sheets.
    private static func container(in window: UIWindow) -> UIView? {
        var candidate = window.rootViewController?.presentedViewController
        while let controller = candidate {
            if Bundle(for: type(of: controller)).bundleIdentifier?.hasPrefix("com.apple.") == true,
               let container = controller.presentationController?.containerView, container.window === window
            {
                return container
            }
            candidate = controller.presentedViewController
        }
        return nil
    }

    /// UIKit has no public notification for the end of another controller's dismissal. Its container
    /// leaving the window is that moment, without polling or a fixed delay.
    private final class ContainerMarker: UIView {
        var detached: (() -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window == nil, detached != nil else { return }
            DispatchQueue.main.async {
                self.detached?()
                self.detached = nil
            }
        }
    }
}
