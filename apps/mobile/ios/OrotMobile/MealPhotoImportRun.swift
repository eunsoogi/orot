import Foundation

/// The bridge can retire an import even when its loader or protected-data wait never returns.
final class MealPhotoImportRun {
    private let lock = NSLock()
    private var retired = false
    private var finished = false
    private var progress: Progress?
    private var cancellation: (() -> Void)?

    var isCancelled: Bool {
        lock.withLock { retired }
    }

    func onCancel(_ action: @escaping () -> Void) {
        let now = lock.withLock {
            if retired {
                return true
            }
            if !finished {
                cancellation = action
            }
            return false
        }
        if now {
            action()
        }
    }

    func track(_ progress: Progress?) {
        let cancel = lock.withLock {
            if retired {
                return true
            }
            if !finished {
                self.progress = progress
            }
            return false
        }
        if cancel {
            requestCancellation(progress)
        }
    }

    func cancel() {
        let pending: (Progress?, (() -> Void)?) = lock.withLock {
            guard !retired, !finished else { return (nil, nil) }
            retired = true
            let value = (progress, cancellation)
            progress = nil
            cancellation = nil
            return value
        }
        // Never call external code while holding the operation lock.
        pending.1?()
        requestCancellation(pending.0)
    }

    private func requestCancellation(_ progress: Progress?) {
        guard let progress else { return }
        // An item provider's cooperative handler must not hold the file or bridge queue.
        DispatchQueue.global(qos: .utility).async { progress.cancel() }
    }

    /// Select success or cancellation once, before returning any files to the bridge.
    func finish() -> Bool {
        lock.withLock {
            finished = true
            progress = nil
            cancellation = nil
            return !retired
        }
    }
}

/// Registry admission is independent of the serial file queue, which may be waiting on protection.
final class MealPhotoImportRegistry {
    private let lock = NSLock()
    private var runs: [String: MealPhotoImportRun] = [:]

    func begin(_ id: String) -> MealPhotoImportRun? {
        lock.withLock {
            guard runs[id] == nil else { return nil }
            let run = MealPhotoImportRun()
            runs[id] = run
            return run
        }
    }

    func cancel(_ id: String) {
        let run = lock.withLock { runs[id] }
        run?.cancel()
    }

    func end(_ id: String) {
        _ = lock.withLock { runs.removeValue(forKey: id) }
    }
}
