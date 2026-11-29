import Foundation

/// A bounded read-only render packet. Native never receives EventKit identity or a write grant.
struct ScheduleTimelinePresentation: Decodable {
    struct Event: Decodable {
        let token: String
        let title: String
        let label: String
        let selected: Bool
        let saved: Bool
    }

    struct Day: Decodable {
        let date: String
        let label: String
        let today: Bool
        let events: [Event]
        let overflowCount: Int
        let overflowLabel: String?
        let singleOverflowLabel: String?
    }

    let sourceReceipts: [String]
    let revision: Int32
    let initialWeek: Int
    let focusedDate: String?
    let todayDate: String?
    let weekHeightBase: Double?
    let captionHeight: Double?
    let initialDensity: Double?
    let rtl: Bool?
    let days: [Day]

    static func decode(_ raw: String) -> Self? {
        guard raw.utf8.count <= 524_288,
              let value = try? JSONDecoder().decode(Self.self, from: Data(raw.utf8)),
              (1 ... 4).contains(value.sourceReceipts.count), value.sourceReceipts.allSatisfy({ UUID(uuidString: $0) != nil }),
              value.revision > 0, (0 ..< ScheduleTimelineCalendar.weekCount).contains(value.initialWeek),
              value.days.count <= 124,
              Set(value.days.map(\.date)).count == value.days.count,
              value.days.allSatisfy(validDay),
              validOptionalDate(value.focusedDate), validOptionalDate(value.todayDate),
              (92 ... 400).contains(value.weekHeightBase ?? 92),
              (1 ... 400).contains(value.captionHeight ?? 44),
              (0 ... 6).contains(value.initialDensity ?? 0)
        else { return nil }
        return value
    }

    private static func validOptionalDate(_ date: String?) -> Bool {
        date.map { ScheduleTimelineCalendar.dayIndex($0) != nil } ?? true
    }

    private static func validDay(_ day: Day) -> Bool {
        guard ScheduleTimelineCalendar.dayIndex(day.date) != nil,
              day.label.utf8.count <= 4096,
              (0 ... 100_000).contains(day.overflowCount),
              day.events.count <= 2,
              Set(day.events.map(\.token)).count == day.events.count
        else { return false }
        return (day.overflowLabel?.utf8.count ?? 0) <= 4096
            && (day.singleOverflowLabel?.utf8.count ?? 0) <= 4096
            && day.events.allSatisfy { event in
                !event.token.isEmpty && event.token.utf8.count <= 128
                    && event.title.utf8.count <= 4096 && event.label.utf8.count <= 8192
            }
    }
}
