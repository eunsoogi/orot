import CoreGraphics
import Foundation

/// A window with a real view ancestry, a controllable first paint and no device files.
typealias RCTDirectEventBlock = ([String: Any]) -> Void

@MainActor final class UIApplication {
    static let shared = UIApplication()
    static let protectedDataDidBecomeAvailableNotification = Notification.Name("unlocked")
    static let protectedDataWillBecomeUnavailableNotification = Notification.Name("locked")
    var isProtectedDataAvailable = true
    enum State { case active, background }
    var applicationState = State.active
}

@MainActor class UIView: NSObject {
    weak var window: UIWindow?
    weak var superview: UIView?
    var frame: CGRect = .zero
    var bounds: CGRect = .zero
    var isUserInteractionEnabled = true, accessibilityElementsHidden = false, clipsToBounds = false
    init(frame: CGRect = .zero) {
        self.frame = frame
    }

    required init?(coder _: NSCoder) {
        nil
    }

    func addSubview(_ view: UIView) {
        view.superview = self
        view.window = window
    }

    func isDescendant(of root: UIView) -> Bool {
        self === root || superview?.isDescendant(of: root) == true
    }

    func didMoveToSuperview() {}
    func didMoveToWindow() {}
    func layoutSubviews() {}
}

@MainActor final class UIWindow: UIView {
    static let didBecomeKeyNotification = Notification.Name("key")
    var isKeyWindow = true
    var rootViewController: UIViewController?
    let screen = Screen()
    let windowScene: Scene? = Scene()
    struct Screen { let scale: CGFloat = 1 }
    struct Scene {
        enum State { case foregroundActive }
        let activationState = State.foregroundActive
    }
}

@MainActor class UIViewController {
    enum Style { case overFullScreen }
    var modalPresentationStyle = Style.overFullScreen
    var isBeingDismissed = false
    weak var presentingViewController: UIViewController?
    var presentedViewController: UIViewController?
    var viewIfLoaded: UIView? = UIView()

    func dismiss(animated _: Bool) {
        if presentingViewController?.presentedViewController === self {
            presentingViewController?.presentedViewController = nil
        }
    }

    func present(_ nav: UINavigationController, animated _: Bool, completion: () -> Void) {
        presentedViewController = nav
        nav.presentingViewController = self
        nav.viewIfLoaded?.window = viewIfLoaded?.window
        let page = nav.viewControllers.first as! MedicalDocumentLocalFileController
        page.appeared(page)
        completion()
    }
}

@MainActor final class UINavigationController: UIViewController {
    let viewControllers: [UIViewController]
    init(rootViewController: UIViewController) {
        viewControllers = [rootViewController]
    }
}

struct UIImage { init?(data _: Data, scale _: CGFloat) {} }
@MainActor final class UIImageView: UIView {
    enum Fit { case scaleAspectFit, scaleAspectFill }
    var image: UIImage?
    var contentMode = Fit.scaleAspectFit, isHidden = false
}

@MainActor final class MedicalDocumentLocalFileController: UIViewController {
    let appeared: (MedicalDocumentLocalFileController) -> Void
    var closed: (() -> Void)?
    var paint: (() -> Bool)?

    init(_ callback: @escaping (MedicalDocumentLocalFileController) -> Void) {
        appeared = callback
    }

    func redrawOnReturn() {}
    func withdraw() {
        closed = nil; paint = nil
    }

    func arm(
        _: MedicalDocumentViewerOriginal,
        canPrepare: @escaping () -> Bool,
        admitPaint: @escaping () -> Bool,
        keepPaint _: @escaping () -> Bool,
    ) -> Bool {
        guard canPrepare() else { return false }
        paint = admitPaint
        return true
    }
}

final class MedicalDocumentThumbnailFileHold: @unchecked Sendable {
    var valid = true
    var retirement: (() -> Void)?
    func current() -> Bool {
        valid
    }

    func observeRetirement(_ action: @escaping () -> Void) {
        retirement = action
    }
}

struct MedicalDocumentViewerOriginal: Sendable { let file = MedicalDocumentThumbnailFileHold() }
enum MedicalDocumentPhotoThumbnail {
    struct Result: Sendable {
        let file = MedicalDocumentThumbnailFileHold()
        let fitsPage = true
        let jpeg = Data()
    }
}

extension MedicalDocumentThumbnailReadPort {
    static var canAccept = true
    static var thumbnails = 0
    static var originals = 0
    static var holdFirst = false
    static var waiting: CheckedContinuation<Void, Never>?
    static var entered: CheckedContinuation<Void, Never>?
    static var lostWindow: @MainActor () -> Void = {}
    static var phaseChanged: @MainActor (Bool) -> Void = { _ in }
    static let capacityAvailable = Notification.Name("capacity")

    static func isVisible(_ tile: UIView) -> Bool {
        tile.window?.isKeyWindow == true && tile.superview != nil && UIApplication.shared.applicationState == .active
    }

    static func observeScrolling(of _: UIView, _: @escaping @MainActor () -> Void) -> [NSKeyValueObservation] {
        []
    }

    static func observePresentationLoss(
        in _: UIWindow, _ lost: @escaping @MainActor () -> Void,
    ) -> [NSObjectProtocol] {
        lostWindow = lost
        return []
    }

    static func observePresentationPhase(
        in _: UIWindow.Scene?, _ changed: @escaping @MainActor (Bool) -> Void,
    ) -> [NSObjectProtocol] {
        phaseChanged = changed
        return []
    }

    enum Outcome<T: Sendable> { case read(T), interrupted, failed }

    static func read(_ source: VisibleSource) async -> Outcome<MedicalDocumentPhotoThumbnail.Result> {
        precondition(source.workerCurrent() && source.current() && UIApplication.shared.isProtectedDataAvailable)
        thumbnails += 1
        return .read(.init())
    }

    static func readViewer(_ source: VisibleSource) async -> Outcome<MedicalDocumentViewerOriginal> {
        precondition(source.current() && source.workerCurrent() && UIApplication.shared.isProtectedDataAvailable)
        originals += 1
        if holdFirst, originals == 1 {
            await withCheckedContinuation {
                waiting = $0
                entered?.resume()
                entered = nil
            }
            // Simulate a response already en route when the lease was cancelled.
            precondition(!source.workerCurrent())
        }
        return .read(.init())
    }
}
