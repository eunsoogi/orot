import EventKit

extension Notification.Name {
    static let scheduleTimelineSourceInvalidated = Notification.Name("OrotScheduleTimelineSourceInvalidated")
}

/// Serializes native invalidation before notifying any UI or bridging observers.
/// Creates no EventKit store or additional calendar read.
enum ScheduleTimelineStoreInvalidation {
    static let observe: NSObjectProtocol = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: nil, queue: nil) { _ in
        ScheduleTimelineReadAuthority.shared.invalidate()
        NotificationCenter.default.post(name: .scheduleTimelineSourceInvalidated, object: nil)
    }
}

@MainActor
final class ScheduleTimelineStoreObserver {
    private var token: NSObjectProtocol?

    init(invalidate: @escaping @MainActor () -> Void) {
        _ = ScheduleTimelineStoreInvalidation.observe
        token = NotificationCenter.default.addObserver(forName: .scheduleTimelineSourceInvalidated, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { invalidate() }
        }
    }

    deinit {
        if let token {
            NotificationCenter.default.removeObserver(token)
        }
    }
}
