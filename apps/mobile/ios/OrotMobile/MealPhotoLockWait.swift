import Foundation
#if canImport(UIKit)
    import UIKit
#endif

/// Lets one step of a photo import outlast a device lock. While the device is locked, protected
/// files cannot be written and picked originals may not be readable, so a step that failed
/// during a lock waits for the unlock and runs again; any other failure is returned at once.
/// The waiting thread is never the main thread.
final class MealPhotoLockWait: @unchecked Sendable {
    /// Follows the real device. It is created before the first step, so no lock is missed.
    static let device = MealPhotoLockWait(followsDevice: true)

    private let condition = NSCondition()
    private var locked = false
    private var locks = 0
    private var pendingUnlock: [() -> Void] = []
    private var unlocks = 0

    init(followsDevice: Bool = false) {
        #if canImport(UIKit)
            if followsDevice {
                follow()
            }
        #endif
    }

    /// Counts the locks so far. A step that starts now passes it to `waitOut`.
    var lockCount: Int {
        condition.withLock { locks }
    }

    /// Returns false at once when no lock came since the count was taken. Otherwise waits for the
    /// unlock and returns true: the step that failed meanwhile can run again.
    func waitOut(since count: Int, cancelled: () -> Bool = { false }) -> Bool {
        condition.withLock {
            guard locked || locks != count else { return false }
            while locked, !cancelled() {
                condition.wait()
            }
            return !cancelled()
        }
    }

    /// Runs a step, and repeats it after the unlock when a lock came while it ran and broke it.
    func run<Value>(_ step: () -> Value, cancelled: () -> Bool = { false }, isBroken: (Value) -> Bool) -> Value {
        var before = lockCount
        var value = step()
        while isBroken(value), waitOut(since: before, cancelled: cancelled), !cancelled() {
            before = lockCount
            value = step()
        }
        return value
    }

    /// Keep only exact unowned cleanup actions; never hold an import waiting for a lock.
    var unlockCount: Int {
        condition.withLock { unlocks }
    }

    func afterUnlock(since count: Int, _ action: @escaping () -> Void) {
        let now = condition.withLock {
            if !locked, unlocks != count {
                return true
            }
            pendingUnlock.append(action)
            return false
        }
        if now {
            action()
        }
    }

    func wake() {
        condition.withLock { condition.broadcast() }
    }

    func deviceLocked() {
        condition.withLock {
            locked = true
            locks += 1
        }
    }

    func deviceUnlocked() {
        let cleanup = condition.withLock {
            locked = false
            unlocks += 1
            condition.broadcast()
            let actions = pendingUnlock
            pendingUnlock = []
            return actions
        }
        cleanup.forEach { $0() }
    }

    #if canImport(UIKit)
        private func follow() {
            let center = NotificationCenter.default
            center.addObserver(
                forName: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil, queue: nil,
            ) { [weak self] _ in self?.deviceLocked() }
            // An unlock right after the lock may be told only by the return of the app.
            for name in [UIApplication.protectedDataDidBecomeAvailableNotification, UIApplication.didBecomeActiveNotification] {
                center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    if UIApplication.shared.isProtectedDataAvailable {
                        self?.deviceUnlocked()
                    }
                }
            }
            DispatchQueue.main.async { [weak self] in
                if !UIApplication.shared.isProtectedDataAvailable {
                    self?.deviceLocked()
                }
            }
        }
    #endif
}
