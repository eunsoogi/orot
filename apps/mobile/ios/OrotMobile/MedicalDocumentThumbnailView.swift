import React
import UIKit
@objc(MedicalDocumentThumbnailView)
final class MedicalDocumentThumbnailView: UIView {
    private struct Source: Equatable {
        let id: String
        let hash: String
        let owner: UInt64
        init?(_ value: NSDictionary?) {
            guard let value, value.count == 3,
                  let id = value["sourceId"] as? String, UUID(uuidString: id)?.uuidString.lowercased() == id,
                  let hash = value["expectedContentHash"] as? String, hash.utf8.count == 71,
                  let revision = value["ownerRevision"] as? String,
                  let owner = UInt64(revision), owner > 0, String(owner) == revision
            else { return nil }
            self.id = id
            self.hash = hash
            self.owner = owner
        }
    }

    @objc var source: NSDictionary? {
        didSet {
            let next = Source(source)
            guard next != selected else { return }
            retireOwner()
            retire()
            selected = next.flatMap { $0.owner > retiredThrough ? $0 : nil }
            evaluate()
        }
    }
    @objc var onPreviewState: RCTDirectEventBlock?
    @objc var viewerRequest: NSNumber? {
        didSet {
            if let viewerRequest, viewerRequest.intValue > 0, viewerRequest != oldValue {
                openViewer()
            }
        }
    }
    @objc var allowRead = true {
        didSet {
            guard allowRead != oldValue else { return }
            if allowRead {
                evaluate()
            } else if displayed == nil {
                retire()
            }
        }
    }
    private let viewer = MedicalDocumentRetainedViewer()
    private var parked = false
    private let view = UIImageView()
    private var selected: Source?
    private var retiredThrough: UInt64 = 0
    private weak var owningWindow: UIWindow?
    private var attachedBefore = false
    private var scrollObservers: [NSKeyValueObservation] = []
    private var subscriptions: [NSObjectProtocol] = []
    private var work: Task<Void, Never>?
    private var demand: MedicalDocumentThumbnailReadPort.Fence?
    private var attempted = false
    private var displayed: MedicalDocumentThumbnailFileHold?
    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        clipsToBounds = true
        view.contentMode = .scaleAspectFill
        view.isUserInteractionEnabled = false
        addSubview(view)
    }
    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        nil
    }
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let window else {
            scrollObservers.removeAll()
            viewer.tileDetached(self)
            if displayed == nil { cancelUnpaintedThumbnail() }
            return
        }
        if owningWindow !== window {
            if attachedBefore {
                retireOwner()
            }
            retire()
            attachedBefore = true
            owningWindow = window
        } else if let displayed, !displayed.current() {
            retireOwner()
            retire()
        }
        subscriptions.forEach(NotificationCenter.default.removeObserver)
        subscriptions.removeAll()
        observeWindow(window)
        observeViewport()
        evaluate()
    }
    deinit {
        subscriptions.forEach(NotificationCenter.default.removeObserver)
        demand?.retire()
        work?.cancel()
    }
    override func didMoveToSuperview() {
        super.didMoveToSuperview()
        if superview == nil { viewer.tileDetached(self) }
        observeViewport()
        evaluate()
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        view.frame = bounds
        if scrollObservers.isEmpty {
            observeViewport()
        }
        evaluate()
    }
    private func observeWindow(_ window: UIWindow) {
        let center = NotificationCenter.default
        subscriptions += MedicalDocumentThumbnailReadPort.observePresentationLoss(in: window) { [weak self] in
            self?.retireOwner()
            self?.retire()
        }
        subscriptions += MedicalDocumentThumbnailReadPort.observePresentationPhase(in: window.windowScene) { [weak self] active in
            self?.presentationPhaseChanged(active)
        }
        for event in [
            MedicalDocumentThumbnailReadPort.capacityAvailable,
            UIApplication.protectedDataDidBecomeAvailableNotification,
            UIApplication.protectedDataWillBecomeUnavailableNotification,
        ] {
            subscriptions.append(center.addObserver(forName: event, object: nil, queue: .main) {
                [weak self] _ in MainActor.assumeIsolated {
                    guard let self else { return }
                    if event == UIApplication.protectedDataWillBecomeUnavailableNotification {
                        cancelUnpaintedThumbnail()
                        viewer.cancelPending()
                    } else {
                        if event == UIApplication.protectedDataDidBecomeAvailableNotification { viewer.redrawOnReturn() }
                        evaluate()
                    }
                }
            })
        }
    }
    private func presentationPhaseChanged(_ active: Bool) {
        parked = !active
        if active { viewer.redrawOnReturn(); evaluate(); return }
        cancelUnpaintedThumbnail()
        viewer.cancelPending()
    }
    private func cancelUnpaintedThumbnail() {
        guard displayed == nil, work != nil else { return }
        demand?.retire()
        demand = nil
        work?.cancel()
        work = nil
        attempted = false
    }
    private func observeViewport() {
        scrollObservers = MedicalDocumentThumbnailReadPort.observeScrolling(of: self) { [weak self] in
            self?.evaluate()
        }
    }
    private func retireOwner() {
        if let selected {
            retiredThrough = max(retiredThrough, selected.owner)
        }
    }
    private func retire() {
        viewer.retire()
        demand?.retire()
        demand = nil
        work?.cancel()
        work = nil
        displayed = nil
        view.image = nil
        onPreviewState?(["available": false])
        attempted = false
    }
    private func visible() -> Bool {
        MedicalDocumentThumbnailReadPort.isVisible(self)
    }
    private func owns(_ exact: Source) -> Bool {
        selected == exact && exact.owner > retiredThrough && visible()
    }
    private func evaluate() {
        guard displayed == nil, !parked, UIApplication.shared.applicationState == .active,
              UIApplication.shared.isProtectedDataAvailable,
              window?.windowScene?.activationState == .foregroundActive
        else { return }
        guard let exact = selected, owns(exact) else { retire(); return }
        guard allowRead, !attempted, MedicalDocumentThumbnailReadPort.canAccept else { return }
        attempted = true
        let lease = MedicalDocumentThumbnailReadPort.Fence()
        demand = lease
        work = Task { @MainActor [weak self] in
            guard let self, demand === lease else { return }
            guard MedicalDocumentThumbnailReadPort.canAccept else {
                retire()
                return
            }
            let outcome = await MedicalDocumentThumbnailReadPort.read(.init(
                sourceID: exact.id, expectedHash: exact.hash,
                current: { [weak self] in self?.parked == false && self?.owns(exact) == true },
                workerCurrent: { lease.current() },
            ))
            guard demand === lease else { return }
            work = nil
            let thumbnail: MedicalDocumentPhotoThumbnail.Result
            switch outcome {
            case let .read(value):
                thumbnail = value
            case .interrupted:
                demand = nil
                attempted = false
                evaluate()
                return
            case .failed:
                onPreviewState?(["available": false])
                return
            }
            guard allowRead, lease.current(), owns(exact), thumbnail.file.current() else { return }
            displayed = thumbnail.file
            thumbnail.file.observeRetirement { [weak self] in
                DispatchQueue.main.async { [weak self] in
                    guard let self, demand === lease else { return }
                    retireOwner()
                    retire()
                }
            }
            guard UIApplication.shared.isProtectedDataAvailable,
                  thumbnail.file.current(), lease.current(), owns(exact) else { retireOwner(); retire(); return }
            view.isHidden = false
            view.contentMode = thumbnail.fitsPage ? .scaleAspectFit : .scaleAspectFill
            view.image = UIImage(data: thumbnail.jpeg, scale: window?.screen.scale ?? 1)
            onPreviewState?(["available": view.image != nil])
        }
    }
    private func openViewer() {
        guard let exact = selected, let displayed, allowRead, owns(exact), displayed.current() else { return }
        viewer.open(from: self, sourceID: exact.id, hash: exact.hash, owner: exact.owner, current: { [weak self] in
            self?.parked == false && self?.owns(exact) == true && self?.displayed === displayed && displayed.current()
        }, unavailable: { [weak self] in
            self?.onPreviewState?(["available": false])
        })
    }
}
