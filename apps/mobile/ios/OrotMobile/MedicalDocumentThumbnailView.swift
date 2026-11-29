import UIKit

/// A visible catalog row may paint a thumbnail only in this exact native
/// view. Neither a successful native result nor any thumbnail URI crosses RN.
@objc(MedicalDocumentThumbnailView)
final class MedicalDocumentThumbnailView: UIView {
    private struct Source: Equatable {
        let id: String
        let hash: String
        let owner: UInt64
        let protection: String

        init?(_ value: NSDictionary?) {
            guard let value, value.count == 4,
                  let id = value["sourceId"] as? String, UUID(uuidString: id)?.uuidString.lowercased() == id,
                  let hash = value["expectedContentHash"] as? String, hash.utf8.count == 71,
                  let revision = value["ownerRevision"] as? String,
                  let owner = UInt64(revision), owner > 0, String(owner) == revision,
                  let protection = value["protectionGeneration"] as? String,
                  UUID(uuidString: protection)?.uuidString.lowercased() == protection
            else { return nil }
            self.id = id
            self.hash = hash
            self.owner = owner
            self.protection = protection
        }
    }

    private final class Demand: @unchecked Sendable {
        private let lock = NSLock()
        private var live = true
        func current() -> Bool {
            lock.withLock { live }
        }

        func retire() {
            lock.withLock { live = false }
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

    private let view = UIImageView()
    private var selected: Source?
    private var retiredThrough: UInt64 = 0
    private weak var owningWindow: UIWindow?
    private var scrollObservers: [NSKeyValueObservation] = []
    private var subscriptions: [NSObjectProtocol] = []
    private var work: Task<Void, Never>?
    private var demand: Demand?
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
        if let owningWindow, owningWindow !== window {
            retireOwner()
        }
        retire()
        owningWindow = window
        subscriptions.forEach(NotificationCenter.default.removeObserver)
        subscriptions.removeAll()
        guard window != nil else { return }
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
        let losses = [
            UIApplication.willResignActiveNotification, UIApplication.protectedDataWillBecomeUnavailableNotification,
            UIApplication.didReceiveMemoryWarningNotification,
            UIWindow.didResignKeyNotification, UIScene.didDisconnectNotification, UIScene.willDeactivateNotification,
            ConversationNativeSceneOwnership.windowReplaced,
        ]
        for name in losses {
            let observer = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    if name == UIWindow.didResignKeyNotification || name == ConversationNativeSceneOwnership.windowReplaced,
                       note.object as? UIWindow !== self.window
                    {
                        return
                    }
                    if name == UIScene.didDisconnectNotification || name == UIScene.willDeactivateNotification,
                       note.object as? UIWindowScene !== self.window?.windowScene
                    {
                        return
                    }
                    self.retireOwner()
                    self.retire()
                }
            }
            subscriptions.append(observer)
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
              UIApplication.shared.isProtectedDataAvailable,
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
        let app = UIApplication.shared
        return selected == exact && exact.owner > retiredThrough && visible() &&
            (app.delegate as? AppDelegate)?.currentEncounterProtectionGeneration(in: app) == exact.protection
    }

    private func evaluate() {
        guard let exact = selected, owns(exact) else { retire(); return }
        guard !attempted, MedicalDocumentThumbnailReadPort.canAccept else { return }
        attempted = true
        let lease = Demand()
        demand = lease
        work = Task { @MainActor [weak self] in
            guard let self, demand === lease else { return }
            // Several tiles can schedule their actor tasks before the first
            // worker submission consumes capacity. Do not lose the later tile.
            guard MedicalDocumentThumbnailReadPort.canAccept else {
                retire()
                return
            }
            let thumbnail = await MedicalDocumentThumbnailReadPort.read(.init(
                sourceID: exact.id, expectedHash: exact.hash,
                current: { [weak self] in self?.owns(exact) == true },
                workerCurrent: { lease.current() },
            ))
            guard demand === lease else { return }
            work = nil
            guard lease.current(), owns(exact), let thumbnail, thumbnail.file.current() else { return }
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
            view.image = UIImage(data: thumbnail.jpeg, scale: window?.screen.scale ?? 1)
        }
    }
}
