import UIKit

/// A visible catalog row may paint a thumbnail only in this exact native
/// view. Neither a successful native result nor any thumbnail URI crosses RN.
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
            // A pushed detail removes the catalog from its window until Back.
            // That is not a presentation loss: a displayed image keeps its
            // owner, file watch and loss observers. Only an unfinished read
            // stops, and the same row may read again when it is shown.
            scrollObservers.removeAll()
            if displayed == nil {
                retire()
            }
            return
        }
        if owningWindow !== window {
            // Another window, or one that replaced a released window, never
            // repaints the previous owner.
            if attachedBefore {
                retireOwner()
            }
            retire()
            attachedBefore = true
            owningWindow = window
        }
        subscriptions.forEach(NotificationCenter.default.removeObserver)
        subscriptions.removeAll()
        observeWindow()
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

    private func observeWindow() {
        let center = NotificationCenter.default
        if let window {
            subscriptions += MedicalDocumentThumbnailReadPort.observePresentationLoss(in: window) { [weak self] in
                self?.retireOwner()
                self?.retire()
            }
        }
        // App or scene deactivation keeps the displayed image; activation only
        // lets a not-yet-displayed tile start its first read.
        subscriptions += MedicalDocumentThumbnailReadPort.observePresentationPhase(in: window?.windowScene) { [weak self] active in
            guard let self else { return }
            parked = !active
            if active {
                evaluate()
            }
        }
        subscriptions.append(center.addObserver(
            forName: MedicalDocumentThumbnailReadPort.capacityAvailable, object: nil, queue: .main,
        ) { [weak self] _ in MainActor.assumeIsolated { self?.evaluate() } })
    }

    private func observeViewport() {
        scrollObservers.removeAll()
        guard window != nil else { return }
        var ancestor = superview
        while let current = ancestor {
            if let scroll = current as? UIScrollView {
                scrollObservers.append(scroll.observe(\.contentOffset, options: [.new]) { [weak self] _, _ in
                    MainActor.assumeIsolated { self?.evaluate() }
                })
            }
            ancestor = current.superview
        }
    }

    private func retireOwner() {
        if let selected {
            retiredThrough = max(retiredThrough, selected.owner)
        }
    }

    private func retire() {
        demand?.retire()
        demand = nil
        work?.cancel()
        work = nil
        displayed = nil
        view.image = nil
        attempted = false
    }

    private func visible() -> Bool {
        guard let window, window === (UIApplication.shared.delegate as? AppDelegate)?.window,
              window.isKeyWindow, !window.isHidden, window.alpha > 0,
              window.windowScene?.activationState == .foregroundActive,
              UIApplication.shared.applicationState == .active,
              !bounds.isEmpty, alpha > 0, !isHidden
        else { return false }
        var area = window.bounds.intersection(convert(bounds, to: window))
        var ancestor = superview
        var inScroll = false
        while let current = ancestor, current !== window {
            guard !current.isHidden, current.alpha > 0 else { return false }
            if current is UIScrollView || current.clipsToBounds {
                area = area.intersection(current.convert(current.bounds, to: window))
            }
            if current is UIScrollView {
                inScroll = true
            }
            ancestor = current.superview
        }
        return inScroll && ancestor === window && !area.isEmpty && !area.isNull
    }

    private func owns(_ exact: Source) -> Bool {
        selected == exact && exact.owner > retiredThrough && visible()
    }

    private func evaluate() {
        // A displayed image stays until a real file change, a new row or a
        // permanent presentation loss retires it. Returning never re-checks it.
        guard displayed == nil,
              !parked, UIApplication.shared.applicationState == .active,
              window?.windowScene?.activationState == .foregroundActive
        else { return }
        guard let exact = selected, owns(exact) else { retire(); return }
        guard allowRead, !attempted, MedicalDocumentThumbnailReadPort.canAccept else { return }
        attempted = true
        let lease = MedicalDocumentThumbnailReadPort.Fence()
        demand = lease
        work = Task { @MainActor [weak self] in
            guard let self, demand === lease else { return }
            // Several tiles can schedule their actor tasks before the first
            // worker submission consumes capacity. Do not lose the later tile.
            guard MedicalDocumentThumbnailReadPort.canAccept else {
                retire()
                return
            }
            let outcome = await MedicalDocumentThumbnailReadPort.read(.init(
                sourceID: exact.id, expectedHash: exact.hash,
                current: { [weak self] in self?.owns(exact) == true },
                workerCurrent: { lease.current() },
            ))
            guard demand === lease else { return }
            work = nil
            let thumbnail: MedicalDocumentPhotoThumbnail.Result
            switch outcome {
            case let .read(value):
                thumbnail = value
            case .interrupted:
                // Deactivation cancelled the first read. If activation already
                // arrived, retry now; otherwise the next activation retries it.
                demand = nil
                attempted = false
                evaluate()
                return
            case .failed:
                return
            }
            guard allowRead, lease.current(), owns(exact), thumbnail.file.current() else { return }
            displayed = thumbnail.file
            thumbnail.file.observeRetirement { [weak self] in
                DispatchQueue.main.async { [weak self] in
                    guard let self, demand === lease else { return }
                    // Never redisplay a replaced file from this admitted row.
                    retireOwner()
                    retire()
                }
            }
            // Reprove after installing the sticky callback, before UIKit paint.
            guard thumbnail.file.current(), lease.current(), owns(exact) else { retireOwner(); retire(); return }
            view.isHidden = false
            view.image = UIImage(data: thumbnail.jpeg, scale: window?.screen.scale ?? 1)
        }
    }
}
