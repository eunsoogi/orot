import ObjectiveC
import UIKit

/// Binds default activity creation intent to the controller; UIKit's style getter does not prove that intent.
@MainActor
struct ActivityPresentation {
    let controller: UIActivityViewController
    let requestedStyle: UIModalPresentationStyle

    init(items: [Any], requestedStyle: UIModalPresentationStyle = .automatic) {
        self.requestedStyle = requestedStyle
        controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
        controller.modalPresentationStyle = requestedStyle
    }

    /// This is a workflow policy, never proof of a non-popover modality or successful presentation.
    func usesSystemManagedPhonePolicy(in window: UIWindow) -> Bool {
        usesSystemManagedPhonePolicy(sourceIdiom: window.traitCollection.userInterfaceIdiom, activityIdiom: controller.traitCollection.userInterfaceIdiom)
    }

    func usesSystemManagedPhonePolicy(sourceIdiom: UIUserInterfaceIdiom, activityIdiom: UIUserInterfaceIdiom) -> Bool {
        requestedStyle == .automatic && sourceIdiom == .phone && activityIdiom == .phone
    }
}

/// Owns a framework UIView source item; UIKit's activity controller rejects arbitrary protocol conformers.
@MainActor
final class PopoverSourceRegion: NSObject {
    private static var retentionKey: UInt8 = 0
    let item = UIView()

    init(view: UIView, rect: CGRect) {
        super.init()
        item.frame = rect
        item.backgroundColor = .clear
        item.isUserInteractionEnabled = false
        item.isAccessibilityElement = false
        item.accessibilityElementsHidden = true
        view.addSubview(item)
    }

    /// The popover retains the region through presentation after the initiating anchor is released.
    func retain(on popover: UIPopoverPresentationController) {
        objc_setAssociatedObject(popover, &Self.retentionKey, self, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    }

    deinit {
        // UIKit tears down presentations on the main actor; the source must not retain an orphan region.
        MainActor.assumeIsolated { item.removeFromSuperview() }
    }
}

/// Protected actions cannot fall back to another window or a same-named sibling.
extension WindowPresentationAnchor {
    static func strictlyVisibleView(_ identifier: String) -> UIView? {
        let windows: [UIView] = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }
            .flatMap(\.windows)
            .filter(\.isKeyWindow)
        return strictlyVisibleView(identifier, in: windows)
    }

    static func strictlyVisibleView(_ identifier: String, in roots: [UIView]) -> UIView? {
        var pending = roots
        var match: UIView?
        while let view = pending.popLast() {
            // A covered retained route may keep the exact native child mounted.
            guard !view.isHidden, view.alpha > 0 else { continue }
            if view.accessibilityIdentifier == identifier, !view.bounds.isEmpty {
                guard match == nil else { return nil }
                match = view
            }
            pending.append(contentsOf: view.subviews)
        }
        return match
    }
}
