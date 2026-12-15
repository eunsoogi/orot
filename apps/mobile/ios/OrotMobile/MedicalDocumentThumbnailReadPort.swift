import UIKit

struct MedicalDocumentThumbnailSource: Equatable {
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

/// Private local read port. Its eventual caller must mint this lease from the
/// active, independently validated visible row and retire it on any change.
@MainActor
enum MedicalDocumentThumbnailReadPort {
    struct VisibleSource {
        let sourceID: String
        let expectedHash: String
        let current: @MainActor () -> Bool
        /// The same exact lease, thread-safe and irreversibly false after retirement.
        let workerCurrent: @Sendable () -> Bool
    }

    final class Fence: @unchecked Sendable {
        private let lock = NSLock()
        private var admitted = true

        func current() -> Bool {
            lock.withLock { admitted }
        }

        func retire() {
            lock.withLock { admitted = false }
        }
    }

    private static let worker = DispatchQueue(label: "orot.medical-photo-thumbnail", qos: .utility)
    private static var pending = 0
    private static let capacity = 8

    static let capacityAvailable = Notification.Name("MedicalDocumentThumbnailCapacityAvailable")
    static var canAccept: Bool {
        pending < capacity
    }

    /// A tile reads only while its exact view is visible in the app's key,
    /// foreground-active window and inside a scrolling catalog viewport.
    static func isVisible(_ tile: UIView) -> Bool {
        guard let window = tile.window, window === (UIApplication.shared.delegate as? AppDelegate)?.window,
              window.isKeyWindow, !window.isHidden, window.alpha > 0,
              window.windowScene?.activationState == .foregroundActive,
              UIApplication.shared.applicationState == .active,
              !tile.bounds.isEmpty, tile.alpha > 0, !tile.isHidden
        else { return false }
        var area = window.bounds.intersection(tile.convert(tile.bounds, to: window))
        var ancestor = tile.superview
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

    /// Scrolling any ancestor catalog re-evaluates the tile; none while detached.
    static func observeScrolling(
        of tile: UIView,
        _ changed: @escaping @MainActor () -> Void,
    ) -> [NSKeyValueObservation] {
        guard tile.window != nil else { return [] }
        var observers: [NSKeyValueObservation] = []
        var ancestor = tile.superview
        while let current = ancestor {
            if let scroll = current as? UIScrollView {
                observers.append(scroll.observe(\.contentOffset, options: [.new]) { _, _ in
                    MainActor.assumeIsolated { changed() }
                })
            }
            ancestor = current.superview
        }
        return observers
    }

    /// Permanent presentation loss must retire the file hold as well as the pixels.
    static func observePresentationLoss(
        in window: UIWindow,
        _ lost: @escaping @MainActor () -> Void,
    ) -> [NSObjectProtocol] {
        // A lock or a temporary key-window loss is not a presentation loss; the
        // image and its owner stay. Only scene disconnect or window replacement retire.
        let names = [
            UIApplication.didReceiveMemoryWarningNotification,
            UIScene.didDisconnectNotification,
            ConversationNativeSceneOwnership.windowReplaced,
        ]
        return names.map { name in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak window] note in
                MainActor.assumeIsolated {
                    guard let window else { return }
                    if name == ConversationNativeSceneOwnership.windowReplaced,
                       note.object as? UIWindow !== window
                    {
                        return
                    }
                    if name == UIScene.didDisconnectNotification,
                       note.object as? UIWindowScene !== window.windowScene
                    {
                        return
                    }
                    lost()
                }
            }
        }
    }

    /// Scene deactivation can happen without an application phase change.
    /// Observe only the calling view's scene and release observers on detach.
    static func observePresentationPhase(
        in scene: UIWindowScene?,
        _ changed: @escaping @MainActor (Bool) -> Void,
    ) -> [NSObjectProtocol] {
        var notifications: [(Notification.Name, AnyObject?, Bool)] = [
            (UIApplication.willResignActiveNotification, nil, false),
            (UIApplication.didBecomeActiveNotification, nil, true),
        ]
        if let scene {
            notifications.append((UIScene.willDeactivateNotification, scene, false))
            notifications.append((UIScene.didActivateNotification, scene, true))
        }
        return notifications.map { name, owner, active in
            NotificationCenter.default.addObserver(forName: name, object: owner, queue: .main) { _ in
                MainActor.assumeIsolated {
                    if !active || UIApplication.shared.applicationState == .active {
                        changed(active)
                    }
                }
            }
        }
    }

    /// Keep loss and resume listeners attached to the exact presentation window.
    static func observeWindow(
        _ window: UIWindow, lost: @escaping @MainActor () -> Void,
        phase: @escaping @MainActor (Bool) -> Void,
        becameReadable: @escaping @MainActor () -> Void, lostRead: @escaping @MainActor () -> Void,
        retryPending: @escaping @MainActor () -> Void,
    ) -> [NSObjectProtocol] {
        let windowLoss = observePresentationLoss(in: window, lost)
        let presentation = observePresentationPhase(in: window.windowScene, phase)
        let events: [(Notification.Name, UIWindow?, @MainActor () -> Void)] = [
            (capacityAvailable, nil, retryPending),
            (UIWindow.didBecomeKeyNotification, window, retryPending),
            (UIApplication.protectedDataDidBecomeAvailableNotification, nil, becameReadable),
            (UIApplication.protectedDataWillBecomeUnavailableNotification, nil, lostRead),
        ]
        let protection = events.map { event, owner, changed in
            NotificationCenter.default.addObserver(forName: event, object: owner, queue: .main) { _ in
                MainActor.assumeIsolated { changed() }
            }
        }
        return windowLoss + presentation + protection
    }

    /// A cancelled or interrupted read may be retried on the next activation;
    /// only a real file read failure is terminal for the row.
    enum Outcome<Value: Sendable> {
        case read(Value)
        case interrupted
        case failed
    }

    static func read(_ source: VisibleSource) async -> Outcome<MedicalDocumentPhotoThumbnail.Result> {
        await read(source) { root, id, hash, current in
            MedicalDocumentPhotoThumbnail.decode(root: root, sourceID: id, expectedHash: hash, current: current)
        }
    }

    static func readViewer(_ source: VisibleSource) async -> Outcome<MedicalDocumentViewerOriginal> {
        await read(source) { root, id, hash, current in
            MedicalDocumentPhotoThumbnail.readOriginal(root: root, sourceID: id, expectedHash: hash, current: current) {
                bytes, fileExtension, hold in
                MedicalDocumentViewerOriginal(bytes: bytes, fileExtension: fileExtension, file: hold)
            }
        }
    }

    private static func read<Value: Sendable>(
        _ source: VisibleSource,
        decode: @escaping @Sendable (URL, String, String, () -> Bool) -> Value?,
    ) async -> Outcome<Value> {
        guard pending < capacity, available(source), !Task.isCancelled else { return .interrupted }
        guard let root = try? MedicalDocumentFileStore().originalDirectoryLocation() else { return .failed }
        let id = source.sourceID, hash = source.expectedHash, current = source.workerCurrent
        let fence = Fence()
        let center = NotificationCenter.default
        let losses = [
            UIApplication.willResignActiveNotification,
            UIApplication.protectedDataWillBecomeUnavailableNotification,
        ]
        // An app-phase or protected-data ABA must not re-admit queued work.
        let tokens = losses.map { event in
            center.addObserver(forName: event, object: nil, queue: nil) { _ in fence.retire() }
        }
        pending += 1
        defer {
            let releasedFullQueue = !canAccept
            pending -= 1
            for token in tokens {
                center.removeObserver(token)
            }
            if releasedFullQueue {
                // Let the current completion settle before resuming another tile.
                DispatchQueue.main.async { center.post(name: capacityAvailable, object: nil) }
            }
        }
        guard available(source) else { return .interrupted }
        let value = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                worker.async {
                    continuation.resume(returning: decode(root, id, hash) { fence.current() && current() })
                }
            }
        } onCancel: {
            fence.retire()
        }
        guard fence.current(), available(source), !Task.isCancelled else { return .interrupted }
        guard let value else { return .failed }
        return .read(value)
    }

    private static func available(_ source: VisibleSource) -> Bool {
        UIApplication.shared.applicationState == .active &&
            UIApplication.shared.isProtectedDataAvailable && source.current() && source.workerCurrent()
    }
}
