import UIKit

/// A bounded, user-triggered native read. It uses the same visible source lease as the file tile.
@MainActor
final class MedicalDocumentRetainedViewer {
    private var work: Task<Void, Never>?
    private var demand: MedicalDocumentThumbnailReadPort.Fence?
    private weak var controller: UINavigationController?
    private var painted = false
    private weak var routeRoot: UIView?
    private var pendingOpen: (@MainActor () -> Void)?

    var isOpen: Bool {
        work != nil || controller != nil
    }

    func open(
        from tile: UIView, sourceID: String, hash: String, owner: UInt64,
        current: @escaping @MainActor () -> Bool,
        unavailable: @escaping @MainActor () -> Void,
    ) {
        guard !isOpen, current(), UIApplication.shared.isProtectedDataAvailable,
              MedicalDocumentThumbnailReadPort.canAccept,
              let window = tile.window, var presenter = window.rootViewController
        else { return }
        while let shown = presenter.presentedViewController {
            guard !shown.isBeingDismissed else { return }
            presenter = shown
        }
        guard let root = presenter.viewIfLoaded, tile.isDescendant(of: root),
              MedicalDocumentViewerLifetime.attach(self, owner: owner, sourceID: sourceID, hash: hash)
        else { return }
        routeRoot = root
        let fence = MedicalDocumentThumbnailReadPort.Fence()
        let workerOwner = MedicalDocumentViewerLifetime.workerWitness(self, owner: owner)
        demand = fence
        // Keep only the unpainted tap. A later grant using the same revision
        // cannot replace the one that admitted this particular request.
        pendingOpen = { [weak self, weak tile, weak root, weak window] in
            guard let tile, let root, let window, tile.window === window,
                  tile.isDescendant(of: root), workerOwner(), current() else { return }
            self?.open(from: tile, sourceID: sourceID, hash: hash, owner: owner,
                       current: current, unavailable: unavailable)
        }
        work = Task { @MainActor [weak self, weak tile, weak presenter, weak window, weak root] in
            let outcome = await MedicalDocumentThumbnailReadPort.readViewer(.init(
                sourceID: sourceID, expectedHash: hash, current: current,
                workerCurrent: { fence.current() && workerOwner() },
            ))
            guard let self, demand === fence else { return }
            work = nil
            if case .interrupted = outcome {
                suspendPending()
                return
            }
            guard case let .read(original) = outcome else {
                if case .failed = outcome, current() {
                    unavailable()
                }
                retire()
                return
            }
            let canPresent = { [weak self] in
                guard let self else { return false }
                return fence.current() && MedicalDocumentViewerLifetime.current(self, owner: owner) &&
                    current() && original.file.current() &&
                    UIApplication.shared.isProtectedDataAvailable
            }
            guard canPresent(), let window, let tile, let root, tile.window === window, tile.isDescendant(of: root),
                  let presenter, presenter.viewIfLoaded?.window === window, presenter.presentedViewController == nil
            else { retire(); return }
            let page = MedicalDocumentLocalFileController { [weak self, weak tile, weak window] page in
                guard let self, demand === fence else { return }
                guard canPresent() else { retire(); return }
                let allowed = { canPresent() && tile?.window === window && window != nil }
                let armed = page.arm(original, canPrepare: allowed, admitPaint: { [weak self] in
                    self?.commitPaint(fence, owner: owner, allowed: allowed) == true
                }, keepPaint: { [weak self] in
                    guard let self else { return false }
                    return MedicalDocumentViewerLifetime.current(self, owner: owner) && original.file.current()
                })
                if !armed {
                    retire()
                }
            }
            let navigation = UINavigationController(rootViewController: page)
            // Keep the originating route hierarchy attached under the opaque viewer.
            navigation.modalPresentationStyle = .overFullScreen
            original.file.observeRetirement { [weak self] in
                DispatchQueue.main.async { [weak self] in
                    guard self?.demand === fence else { return }
                    self?.retire()
                }
            }
            guard canPresent() else { retire(); return }
            controller = navigation
            page.closed = { [weak self] in self?.retire() }
            presenter.present(navigation, animated: true) { [weak self, weak navigation] in
                guard self?.demand !== fence else { return }
                navigation?.dismiss(animated: false)
            }
        }
    }

    private func commitPaint(
        _ fence: MedicalDocumentThumbnailReadPort.Fence, owner: UInt64, allowed: () -> Bool,
    ) -> Bool {
        guard demand === fence else { return false }
        guard allowed(), MedicalDocumentViewerLifetime.publish(self, owner: owner, paint: UUID()) else {
            if !painted {
                retire()
            }
            return false
        }
        pendingOpen = nil
        painted = true
        return true
    }

    func redrawOnReturn() {
        (controller?.viewControllers.first as? MedicalDocumentLocalFileController)?.redrawOnReturn()
    }

    /// The tile has already checked the app, scene and file access. A queue
    /// notification can arrive more than once, including during an active read.
    func resumePending() {
        guard demand == nil, let retry = pendingOpen, MedicalDocumentThumbnailReadPort.canAccept else { return }
        pendingOpen = nil
        retry()
    }

    func suspendPending() {
        guard demand != nil, !painted else { return }
        let retry = pendingOpen
        retire()
        pendingOpen = retry
    }

    func cancelPending() {
        if !painted {
            retire()
        }
    }

    func tileDetached(_ tile: UIView) {
        // A temporary window detach of the same retained hierarchy is not retirement.
        if tile.superview == nil || routeRoot.map({ !tile.isDescendant(of: $0) }) == true {
            retire()
        } else {
            suspendPending()
        }
    }

    func retire() {
        pendingOpen = nil
        demand?.retire()
        demand = nil
        work?.cancel()
        work = nil
        if let controller {
            // Clear pixels synchronously before the owned local screen is removed.
            (controller.viewControllers.first as? MedicalDocumentLocalFileController)?.withdraw()
            controller.dismiss(animated: false)
        }
        controller = nil
        routeRoot = nil
        painted = false
        MedicalDocumentViewerLifetime.detach(self)
    }
}
