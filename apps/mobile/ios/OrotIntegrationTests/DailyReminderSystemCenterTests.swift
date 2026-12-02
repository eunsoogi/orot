import Foundation
@testable import Orot
import UserNotifications
import XCTest

/// This opt-in check observes the OS scheduler; delivery and taps require a separate UI journey.
final class DailyReminderSystemCenterTests: XCTestCase {
    func testDailyPreferenceRegistersPrivacySafeRequestWithSystemCenter() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["OROT_DAILY_REMINDER_SYSTEM_TEST"] == "YES",
                          "Requires a disposable, explicitly allocated app installation")
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        XCTAssertEqual(settings.authorizationStatus, .authorized, "Grant notification permission on the disposable installation first")
        guard settings.authorizationStatus == .authorized else { return }
        let identifier = DailyReminderNotifications.requestIdentifier
        let before = await center.pendingNotificationRequests()
        let deliveredBefore = await center.deliveredNotifications()
        XCTAssertFalse(before.contains { $0.identifier == identifier }, "A pre-existing daily reminder must not be replaced")
        XCTAssertFalse(deliveredBefore.contains { $0.request.identifier == identifier }, "A pre-existing delivery must not be removed")
        guard !before.contains(where: { $0.identifier == identifier }),
              !deliveredBefore.contains(where: { $0.request.identifier == identifier }) else { return }

        let suite = "daily-reminder-system-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer {
            center.removePendingNotificationRequests(withIdentifiers: [identifier])
            center.removeDeliveredNotifications(withIdentifiers: [identifier])
            defaults.removePersistentDomain(forName: suite)
        }
        // The real wall clock determines the next calendar request; no device clock is changed.
        let future = Date().addingTimeInterval(5 * 60)
        let time = Calendar.current.dateComponents([.hour, .minute], from: future)
        let scheduler = DailyReminderNotifications(defaults: defaults)
        let result = try await scheduler.save([
            "enabled": true, "hour": XCTUnwrap(time.hour), "minute": XCTUnwrap(time.minute),
        ])
        XCTAssertEqual(result["status"] as? String, "scheduled")
        let pending = await center.pendingNotificationRequests().filter { $0.identifier == identifier }
        XCTAssertEqual(pending.count, 1)
        let request = try XCTUnwrap(pending.first)
        XCTAssertEqual(request.content.title, "오롯")
        XCTAssertEqual(request.content.body, "오늘의 기록을 확인해 보세요.")
        XCTAssertEqual(request.content.userInfo as? [String: String], ["kind": "daily_report"])
        let trigger = try XCTUnwrap(request.trigger as? UNCalendarNotificationTrigger)
        XCTAssertTrue(trigger.repeats)
        XCTAssertEqual(trigger.dateComponents.hour, time.hour)
        XCTAssertEqual(trigger.dateComponents.minute, time.minute)
        XCTAssertNil(trigger.dateComponents.timeZone)
        XCTAssertNotNil(trigger.nextTriggerDate())
    }

    /// Hold the application, notification center, content and civil time fixed while changing trigger repetition.
    func testDailyCalendarTriggerRegistrationComparedWithOneShot() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["OROT_DAILY_REMINDER_TRIGGER_COMPARISON"] == "YES",
                          "Requires a disposable, explicitly allocated app installation")
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        XCTAssertEqual(settings.authorizationStatus, .authorized, "Grant notification permission first")
        guard settings.authorizationStatus == .authorized else { return }

        let time = Calendar.current.dateComponents([.hour, .minute], from: Date().addingTimeInterval(5 * 60))
        let hour = try XCTUnwrap(time.hour)
        let minute = try XCTUnwrap(time.minute)
        let preference = try XCTUnwrap(DailyReminderPreference([
            "enabled": true, "hour": hour, "minute": minute,
        ]))
        let daily = preference.request()
        let repeating = try XCTUnwrap(daily.trigger as? UNCalendarNotificationTrigger)
        XCTAssertTrue(repeating.repeats)
        let once = UNCalendarNotificationTrigger(dateMatching: repeating.dateComponents, repeats: false)
        let now = Date()
        let repeatDate = try XCTUnwrap(repeating.nextTriggerDate(), "Repeating trigger has no next date")
        let onceDate = try XCTUnwrap(once.nextTriggerDate(), "One-shot trigger has no next date")
        guard repeatDate > now, onceDate > now, repeatDate == onceDate else {
            return XCTFail("Both triggers must target the same future occurrence before either add")
        }

        // Separate test-owned identifiers keep replacement and cleanup from influencing the other request.
        let repeatID = "daily-reminder-trigger-comparison-\(UUID().uuidString)"
        let onceID = "daily-reminder-trigger-comparison-\(UUID().uuidString)"
        defer {
            center.removePendingNotificationRequests(withIdentifiers: [repeatID, onceID])
            center.removeDeliveredNotifications(withIdentifiers: [repeatID, onceID])
        }
        let repeatOutcome = await registerComparisonRequest(
            UNNotificationRequest(identifier: repeatID, content: daily.content, trigger: repeating), in: center,
        )
        let onceOutcome = await registerComparisonRequest(
            UNNotificationRequest(identifier: onceID, content: daily.content, trigger: once), in: center,
        )
        let summary = "repeating=\(repeatOutcome); one-shot=\(onceOutcome)"
        let receipt = XCTAttachment(string: summary)
        receipt.name = "daily-reminder-trigger-comparison"
        receipt.lifetime = .keepAlways
        add(receipt)
        XCTAssertTrue(repeatOutcome == "pending" && onceOutcome == "pending", summary)
    }

    /// Keep only the system error classification and require pending readback after an accepted add.
    private func registerComparisonRequest(_ request: UNNotificationRequest, in center: UNUserNotificationCenter) async -> String {
        do {
            try await center.add(request)
            let pending = await center.pendingNotificationRequests()
            return pending.contains { $0.identifier == request.identifier } ? "pending" : "accepted-without-pending"
        } catch {
            let native = error as NSError
            return native.domain == UNErrorDomain ? "UNErrorDomain/\(native.code)" : "other-error"
        }
    }

    /// Compare trigger classes under one authorized app; these requests never enter the product scheduler.
    func testNotificationTriggerClassRegistrationComparison() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["OROT_NOTIFICATION_TRIGGER_CLASS_COMPARISON"] == "YES",
                          "Requires a disposable, explicitly allocated app installation")
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        XCTAssertEqual(settings.authorizationStatus, .authorized)
        guard settings.authorizationStatus == .authorized else { return }
        let content = UNMutableNotificationContent()
        content.title = "Synthetic notification"
        content.body = "Synthetic comparison"
        let components = Calendar.current.dateComponents([.hour, .minute], from: Date().addingTimeInterval(5 * 60))
        let calendar = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
        guard let next = calendar.nextTriggerDate(), next > Date() else {
            return XCTFail("Calendar trigger must resolve to a future occurrence")
        }
        let cases: [(String, UNNotificationTrigger?)] = [
            ("calendar", calendar),
            ("interval", UNTimeIntervalNotificationTrigger(timeInterval: 300, repeats: false)),
            ("immediate", nil),
        ]
        var rows = ["authorization=\(settings.authorizationStatus.rawValue)"]
        for (kind, trigger) in cases {
            let identifier = "trigger-class-comparison-\(UUID().uuidString)"
            let result: String
            do {
                try await center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))
                result = "accepted"
            } catch {
                // Keep Apple's fixed domain and numeric code only. NSError details can contain system data.
                let native = error as NSError
                result = native.domain == UNErrorDomain ? "rejected-un,code=UNErrorDomain/\(native.code)" : "rejected-other"
            }
            let pending = await center.pendingNotificationRequests().contains { $0.identifier == identifier }
            rows.append("\(kind)=\(result),pending=\(pending ? "yes" : "no")")
            // Remove only this test-owned request before comparing the next trigger.
            center.removePendingNotificationRequests(withIdentifiers: [identifier])
            center.removeDeliveredNotifications(withIdentifiers: [identifier])
        }
        let receipt = XCTAttachment(string: rows.joined(separator: "; "))
        receipt.name = "notification-trigger-class-comparison"
        receipt.lifetime = .keepAlways
        add(receipt)
    }
}
