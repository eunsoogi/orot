import Foundation
import UserNotifications

enum ReminderNotificationCopy {
    /// Notification titles are explicit copy; iOS does not infer them from CFBundleDisplayName.
    static var title: String {
        NSLocalizedString(
            "reminderNotification.title",
            tableName: "ReminderCopy",
            comment: "Shared name shown as the title of reminder notifications",
        )
    }
}

/// A preference contains only an explicit opt-in and a wall-clock time, never health data.
struct DailyReminderPreference {
    let enabled: Bool
    let hour: Int
    let minute: Int

    init?(_ value: [String: Any]) {
        guard let enabled = value["enabled"] as? Bool,
              let hour = value["hour"] as? Int, (0 ... 23).contains(hour),
              let minute = value["minute"] as? Int, (0 ... 59).contains(minute)
        else { return nil }
        self.enabled = enabled
        self.hour = hour
        self.minute = minute
    }

    var dictionary: [String: Any] {
        ["enabled": enabled, "hour": hour, "minute": minute]
    }

    func request() -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = ReminderNotificationCopy.title
        // Native reconciliation can run before the React Native catalog is available.
        content.body = NSLocalizedString(
            "dailyReportReminder.body",
            tableName: "ReminderCopy",
            comment: "Daily report reminder body",
        )
        content.userInfo = ["kind": "daily_report"]
        // No fixed timezone: the selected civil time follows the device when traveling.
        var components = DateComponents()
        components.hour = hour
        components.minute = minute
        return UNNotificationRequest(
            identifier: DailyReminderNotifications.requestIdentifier,
            content: content,
            trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: true),
        )
    }
}

protocol DailyReminderCenter {
    func authorizationStatus() async -> String
    func requestAuthorization() async throws -> String
    func pendingRequest(_ identifier: String) async -> UNNotificationRequest?
    func add(_ request: UNNotificationRequest) async throws
    func cancel(_ identifier: String)
}

private struct SystemDailyReminderCenter: DailyReminderCenter {
    let center: UNUserNotificationCenter
    func authorizationStatus() async -> String {
        await AppointmentReminderNotifications.shared.authorizationStatus()
    }

    func requestAuthorization() async throws -> String {
        try await AppointmentReminderNotifications.shared.requestAuthorization()
    }

    func pendingRequest(_ identifier: String) async -> UNNotificationRequest? {
        await center.pendingNotificationRequests().first { $0.identifier == identifier }
    }

    func add(_ request: UNNotificationRequest) async throws {
        #if OROT_TESTS
            try await DailyReminderDiagnostic.aroundAdd { try await center.add(request) }
        #else
            try await center.add(request)
        #endif
    }

    func cancel(_ identifier: String) {
        recordDailyReminderDiagnostic(.cancel)
        center.removePendingNotificationRequests(withIdentifiers: [identifier])
        center.removeDeliveredNotifications(withIdentifiers: [identifier])
    }
}

private extension UNNotificationRequest {
    /// An older title, payload or wall-clock trigger still needs replacement.
    func matchesDailyReminder(_ expected: UNNotificationRequest) -> Bool {
        guard identifier == expected.identifier,
              let current = trigger as? UNCalendarNotificationTrigger,
              let desired = expected.trigger as? UNCalendarNotificationTrigger,
              current.repeats == desired.repeats,
              current.dateComponents == desired.dateComponents
        else { return false }
        return content.title == expected.content.title &&
            content.subtitle == expected.content.subtitle &&
            content.body == expected.content.body &&
            content.sound == expected.content.sound &&
            content.badge == expected.content.badge &&
            content.attachments.isEmpty &&
            (content.userInfo as NSDictionary).isEqual(expected.content.userInfo as NSDictionary)
    }
}

/// Serializes asynchronous updates so an older add cannot undo a later disable.
actor DailyReminderNotifications {
    static let shared = DailyReminderNotifications()
    static let requestIdentifier = "com.orot.daily-report"
    private let defaults: UserDefaults
    private let center: any DailyReminderCenter
    private static let preferenceKey = "com.orot.daily-report.preference"
    private var preference: DailyReminderPreference?
    private var pending: Task<[String: Any], Never>?

    init(defaults: UserDefaults = .standard, center: (any DailyReminderCenter)? = nil) {
        self.defaults = defaults
        self.center = center ?? SystemDailyReminderCenter(center: .current())
    }

    func read() -> [String: Any]? {
        savedPreference()?.dictionary
    }

    private func savedPreference() -> DailyReminderPreference? {
        if let preference {
            return preference
        }
        // This actor is the only writer. Reuse a known value, but do not
        // cache an unavailable preference while protected storage may be locked.
        guard let value = defaults.dictionary(forKey: Self.preferenceKey) else { return nil }
        preference = DailyReminderPreference(value)
        return preference
    }

    func save(_ value: [String: Any]) async -> [String: Any] {
        guard let preference = DailyReminderPreference(value) else {
            recordDailyReminderDiagnostic(.dailyInvalidPreference)
            return ["status": "error", "requestIdentifiers": []]
        }
        defaults.set(preference.dictionary, forKey: Self.preferenceKey)
        self.preference = preference
        return await enqueue(requestPermission: preference.enabled)
    }

    func reconcile() async -> [String: Any] {
        await enqueue(requestPermission: false)
    }

    private func enqueue(requestPermission: Bool) async -> [String: Any] {
        let previous = pending
        let operation = Task {
            _ = await previous?.value
            return await self.apply(requestPermission: requestPermission)
        }
        pending = operation
        return await operation.value
    }

    private func apply(requestPermission: Bool) async -> [String: Any] {
        guard let preference = savedPreference(), preference.enabled else {
            recordDailyReminderDiagnostic(.dailyDisabled)
            cancel()
            return ["status": "disabled", "requestIdentifiers": []]
        }
        do {
            if requestPermission, await center.authorizationStatus() == "notDetermined" {
                _ = try await center.requestAuthorization()
            }
            let authorization = await center.authorizationStatus()
            recordDailyReminderDiagnostic(.authorizationCheck, authorization: .init(status: authorization))
            guard authorization == "authorized" else {
                recordDailyReminderDiagnostic(.dailyAuthorizationRejected)
                cancel()
                return ["status": authorization == "denied" ? "denied" : "error",
                        "authorization": authorization, "requestIdentifiers": []]
            }
            let request = preference.request()
            // Avoid replacing an already valid request on foreground reconciliation.
            if await center.pendingRequest(request.identifier)?.matchesDailyReminder(request) != true {
                try await center.add(request)
            }
            return ["status": "scheduled", "authorization": authorization,
                    "requestIdentifiers": [Self.requestIdentifier]]
        } catch {
            recordDailyReminderDiagnostic(.dailyRollback, error: error)
            // Do not leave an obsolete time installed after a failed replacement.
            cancel()
            return ["status": "error", "requestIdentifiers": []]
        }
    }

    private func cancel() {
        center.cancel(Self.requestIdentifier)
    }
}
