import UIKit

/// What the shipping date sheet and document viewer take from React, the device window
/// and files. Everything that decides a frame is compiled from the app itself.
@MainActor
enum HostWindow {
    static var fontScale: CGFloat = 1
    static var obstacles: [CGRect] = []
    static var rail: (side: String, frame: CGRect)?
    static var current: UIView?

    /// A command-line process has no application and so no UIWindow. The one class that waits
    /// for its window gets the root view, which has the same bounds and coordinates.
    static func attach(_ type: UIView.Type) {
        let window: @convention(block) (UIView) -> UIView? = { view in
            MainActor.assumeIsolated { current.flatMap { view.isDescendant(of: $0) ? $0 : nil } }
        }
        precondition(class_addMethod(type, #selector(getter: UIView.window), imp_implementationWithBlock(window), "@@:"))
    }

    /// Without a window UIKit derives no safe area. This gives each view the part of the
    /// top inset that its own frame lies under, as UIKit does.
    static func setSafeTop(_ top: CGFloat, in root: UIView) {
        let selector = NSSelectorFromString("_setSafeAreaInsets:updateSubviewsDuringNextLayoutPass:")
        typealias Setter = @convention(c) (UIView, Selector, UIEdgeInsets, Bool) -> Void
        func apply(_ view: UIView) {
            let inset = max(0, top - view.convert(view.bounds, to: root).minY)
            unsafeBitCast(view.method(for: selector), to: Setter.self)(view, selector, UIEdgeInsets(top: inset, left: 0, bottom: 0, right: 0), false)
            view.subviews.forEach(apply)
        }
        apply(root)
    }
}

@MainActor
extension FloatingTopActionGeometry {
    static func line(in _: UIView) -> CGFloat {
        line(fontScale: HostWindow.fontScale, displayScale: 3)
    }

    static func obstacles(in _: UIView) -> [CGRect] {
        HostWindow.obstacles
    }
}

final class GlassIconButton: UIButton {
    var symbolName = ""
    var actionLabel = ""
    var actionTestID = "" {
        didSet { accessibilityIdentifier = actionTestID }
    }

    var disabled = false {
        didSet { isEnabled = !disabled }
    }

    var navigationAction: NSDictionary?
    var onGlassIconPress: (([AnyHashable: Any]?) -> Void)?
}

final class NavigationGlassSurfaceView: UIView {
    var actions: NSArray = []
    var onAction: (([AnyHashable: Any]?) -> Void)?
    var isPageDock = false
    var layoutMode = "bottom"
    var railTopInset: CGFloat = 0
    var railBottomInset: CGFloat = 0
    var railRightInset: CGFloat = 0
    var railAvailableHeight: CGFloat = 0
    var contextualButtons: [String: UIButton] = [:]
    var railActionOwner: String?
    var scrollRailPlan: NSDictionary?
}

enum NavigationRootGlassBar {
    static let exteriorWidth: CGFloat = 48
}

final class NavigationDockedKeyboard {
    var changed: (() -> Void)?
    func attach(to _: UIWindow?) {}
    func frame(in _: UIWindow) -> CGRect? {
        nil
    }
}

@MainActor
enum NavigationSurfaceGeometry {
    static func attachedRailReceipt(in _: UIWindow) -> String? {
        HostWindow.rail.map { _ in "synthetic-rail" }
    }

    static func mountedFrame(in _: UIWindow) -> (side: String, frame: CGRect)? {
        HostWindow.rail
    }

    static func attachedRailIsPaged(in _: UIWindow) -> Bool {
        false // This host injects geometry, not a mounted native scroll portal.
    }

    static func isVisible(_: UIView) -> Bool {
        true
    }
}

struct MedicalDocumentViewerOriginal {
    enum Content {
        case pdf(Data), text(String)
    }

    let content: Content
}

@MainActor
enum MedicalDocumentFileRaster {
    static func pdf(_ bytes: Data) -> CGPDFDocument? {
        CGDataProvider(data: bytes as CFData).flatMap(CGPDFDocument.init)
    }

    static func fittedPage(_ page: CGPDFPage, maximum: CGFloat) -> CGSize? {
        let box = page.getBoxRect(.mediaBox)
        return CGSize(width: maximum, height: maximum * box.height / box.width)
    }

    static func paintPage(_: CGPDFPage, in _: CGRect, on _: CGContext) {}
}
