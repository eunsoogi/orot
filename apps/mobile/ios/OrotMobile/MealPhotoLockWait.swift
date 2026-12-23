import Foundation
#if canImport(UIKit)
    import UIKit
#endif

/// Lets one step of a photo import outlast a device lock. Protected files cannot be written
/// while the device is locked, so a step that a lock broke waits for the unlock and runs
/// again; any other failure is returned at once. The waiting thread is never the main thread.
final class MealPhotoLockWait: @unchecked Sendable {
    /// Follows the real device. It is created before the first step, so no lock is missed.
    static let device = MealPhotoLockWait(followsDevice: true)

    private let condition = NSCondition()
    private var locked = false
    private var locks = 0

    init(followsDevice: Bool = false) {
        #if canImport(UIKit)
            if followsDevice {
                follow()
            }
        #endif
    }

    /// Runs a step, and repeats it after the unlock when a lock came while it ran and broke it.
    func run<Value>(_ step: () -> Value, isBroken: (Value) -> Bool) -> Value {
        while true {
            let before = condition.withLock { locks }
            let value = step()
            guard isBroken(value) else { return value }
            condition.lock()
            defer { condition.unlock() }
            guard locked || locks != before else { return value }
            while locked {
                condition.wait()
            }
        }
    }

    func deviceLocked() {
        condition.withLock {
            locked = true
            locks += 1
        }
    }

    func deviceUnlocked() {
        condition.withLock {
            locked = false
            condition.broadcast()
        }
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
