import Foundation

/// Native lock shared by local revocation, runtime replacement, and the
/// application side of the canonical transaction's finalizer.
final class OwnedPhotoStockGate: @unchecked Sendable {
    private let lock = NSRecursiveLock()
    private var epoch = UUID()
    private var blocked = false
    private var observers: [UUID: @Sendable () -> Void] = [:]

    func capture() -> UUID {
        lock.withLock { epoch }
    }

    func isCurrent(_ expected: UUID) -> Bool {
        lock.withLock { epoch == expected }
    }

    func admitsEnrollment() -> Bool {
        lock.withLock { !blocked }
    }

    func whileStable<T>(_ body: () -> T) -> T {
        lock.withLock(body)
    }

    func enableEnrollment() {
        lock.withLock { blocked = false }
    }

    /// Deny live and in-flight use before asking Keychain to settle. The
    /// result reports only durable tombstone success, independent of SQLite.
    func revokeEnrollment(persistTombstone: () -> Bool) -> Bool {
        lock.withLock {
            blocked = true
            retire()
            return persistTombstone()
        }
    }

    func invalidate() {
        lock.withLock { retire() }
    }

    func observe(_ expected: UUID, notify: @escaping @Sendable () -> Void) -> () -> Void {
        let key = UUID()
        let registered = lock.withLock {
            guard epoch == expected else { return false }
            observers[key] = notify
            return true
        }
        if !registered {
            DispatchQueue.main.async(execute: notify)
        }
        return { [weak self] in self?.lock.withLock { _ = self?.observers.removeValue(forKey: key) } }
    }

    private func retire() {
        epoch = UUID()
        let notify = observers
        observers.removeAll()
        for callback in notify.values {
            DispatchQueue.main.async(execute: callback)
        }
    }
}
