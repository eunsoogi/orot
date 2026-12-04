import UIKit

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

    /// Permanent presentation loss must retire the file hold as well as the pixels.
    static func observePresentationLoss(
        in window: UIWindow,
        _ lost: @escaping @MainActor () -> Void,
    ) -> [NSObjectProtocol] {
        // A lock notification is not a presentation loss; the image stays.
        let names = [
            UIApplication.didReceiveMemoryWarningNotification,
            UIWindow.didResignKeyNotification, UIScene.didDisconnectNotification,
            ConversationNativeSceneOwnership.windowReplaced,
        ]
        return names.map { name in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak window] note in
                MainActor.assumeIsolated {
                    guard let window else { return }
                    if name == UIWindow.didResignKeyNotification || name == ConversationNativeSceneOwnership.windowReplaced,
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

    static func read(_ source: VisibleSource) async -> MedicalDocumentPhotoThumbnail.Result? {
        guard pending < capacity, available(source), !Task.isCancelled,
              let root = try? MedicalDocumentFileStore().originalDirectoryLocation()
        else { return nil }
        let id = source.sourceID, hash = source.expectedHash, current = source.workerCurrent
        let fence = Fence()
        let center = NotificationCenter.default
        let losses = [UIApplication.willResignActiveNotification, UIApplication.protectedDataWillBecomeUnavailableNotification]
        // A lock/background ABA cannot re-admit work still waiting on the worker.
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
        guard available(source) else { return nil }
        let thumbnail = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                worker.async {
                    continuation.resume(returning: MedicalDocumentPhotoThumbnail.decode(
                        root: root, sourceID: id, expectedHash: hash, current: { fence.current() && current() },
                    ))
                }
            }
        } onCancel: {
            fence.retire()
        }
        guard fence.current(), available(source), !Task.isCancelled else { return nil }
        return thumbnail
    }

    private static func available(_ source: VisibleSource) -> Bool {
        UIApplication.shared.applicationState == .active &&
            UIApplication.shared.isProtectedDataAvailable && source.current() && source.workerCurrent()
    }
}
