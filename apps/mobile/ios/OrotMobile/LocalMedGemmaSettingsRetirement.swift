import Foundation

/// App-lifecycle revocation of an already-issued native Settings operation.
/// This tracks a cancellation boundary only; it cannot approve or start setup.
final class LocalMedGemmaSettingsRetirement: @unchecked Sendable {
    static let shared = LocalMedGemmaSettingsRetirement()

    final class Bridge: @unchecked Sendable {
        fileprivate let registry: UUID
        fileprivate var retired = false
        fileprivate init(registry: UUID) {
            self.registry = registry
        }
    }

    /// Only this file can mint lifecycle authority for a binding.
    struct BindingAuthority {
        fileprivate init() {}
    }

    private struct Entry {
        let bridge: Bridge
        weak var scene: AnyObject?
        weak var window: AnyObject?
        let binding: Binding
        let cancel: @Sendable () -> Void
    }

    private let id = UUID()
    private let lock = NSLock()
    private var active: Entry?
    private var protectedDataAvailable = false

    func makeBridge() -> Bridge {
        Bridge(registry: id)
    }

    /// Only native Settings may bind an approved action; this veto is not a grant.
    func replace(
        bridge: Bridge, scene: AnyObject, window: AnyObject,
        cancel: @escaping @Sendable () -> Void,
    ) -> Binding? {
        let binding = Binding(BindingAuthority())
        let result: (accepted: Bool, cancel: (@Sendable () -> Void)?) = lock.withLock {
            guard protectedDataAvailable, bridge.registry == id, !bridge.retired else { return (false, nil) }
            let previous = takeCurrent()
            active = Entry(bridge: bridge, scene: scene, window: window, binding: binding, cancel: cancel)
            return (true, previous)
        }
        // Never call an app or transport cancellation hook under the owner lock.
        result.cancel?()
        return result.accepted ? binding : nil
    }

    /// A committed staging rename survives revocation, but its old UI owner does not.
    func owns(_ binding: Binding) -> Bool {
        lock.withLock { active?.binding === binding }
    }

    func complete(_ binding: Binding) {
        lock.withLock {
            if active?.binding === binding {
                binding.complete(BindingAuthority())
                active = nil
            }
        }
    }

    func retire(binding: Binding) {
        retireMatching { $0.binding === binding }
    }

    func retire(_ bridge: Bridge) {
        let cancel: (@Sendable () -> Void)? = lock.withLock {
            guard bridge.registry == id else { return nil }
            bridge.retired = true
            return active?.bridge === bridge ? takeCurrent() : nil
        }
        cancel?()
    }

    func retire(scene: AnyObject, window: AnyObject) {
        retireMatching { $0.scene === scene && $0.window === window }
    }

    /// UIKit may have removed the window by the time it reports a disconnect.
    func retire(disconnectedScene: AnyObject) {
        retireMatching { $0.scene === disconnectedScene }
    }

    func retire(window: AnyObject) {
        retireMatching { $0.window === window }
    }

    private func retireMatching(_ matches: (Entry) -> Bool) {
        let cancel: (@Sendable () -> Void)? = lock.withLock {
            guard let active, matches(active) else { return nil }
            return takeCurrent()
        }
        cancel?()
    }

    /// Native OS observation only; unlock never restores a retired binding.
    func observeProtectedDataAvailable() {
        lock.withLock { protectedDataAvailable = true }
    }

    /// Only the app-wide native protected-data callback retires all owners.
    func retireForProtectedDataLoss() {
        let cancel = lock.withLock {
            protectedDataAvailable = false
            return takeCurrent()
        }
        cancel?()
    }

    /// The veto becomes visible before a successor can replace the old entry.
    /// Call only while holding the registry lock; cancellation itself is external.
    private func takeCurrent() -> (@Sendable () -> Void)? {
        guard let entry = active else { return nil }
        entry.binding.revoke(BindingAuthority())
        active = nil
        return entry.cancel
    }
}
