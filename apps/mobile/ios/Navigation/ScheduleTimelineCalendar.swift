import Foundation

/// Matches the app's ISO civil date domain for the scrolling Calendar, not the local event store.
enum ScheduleTimelineCalendar {
    static let weekCount = 438_238
    static let day: TimeInterval = 86400
    static let calendar: Calendar = {
        var result = Calendar(identifier: .iso8601)
        result.timeZone = TimeZone(secondsFromGMT: 0)!
        return result
    }()

    /// An iPhone's primary language is independent of its Region setting and
    /// of this bundle's supported localizations. Share the same tag with React.
    static let displayLanguage = Locale.preferredLanguages.first?.replacingOccurrences(of: "_", with: "-") ?? "ko"

    /// The native scrolling captions and data-free civil labels use the same
    /// iPhone language; calendar arithmetic stays Gregorian/UTC, independent of Region.
    static func displayDateFormatter(includeDay: Bool) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: displayLanguage)
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = calendar.timeZone
        formatter.setLocalizedDateFormatFromTemplate(includeDay ? "yyyyMMMMd" : "yyyyMMMM")
        return formatter
    }

    static let origin = calendar.date(from: DateComponents(year: 1600, month: 12, day: 31))!
    private static let baseMonth = 1600 * 12 + 12

    static func date(week: Int, day: Int) -> Date {
        origin.addingTimeInterval(Double(week * 7 + day) * Self.day)
    }

    private static func month(_ index: Int, day: Int) -> Int {
        let parts = calendar.dateComponents([.year, .month], from: date(week: index, day: day))
        return (parts.year ?? 1600) * 12 + (parts.month ?? 12)
    }

    static func precedingCaptions(_ index: Int) -> Int {
        month(index, day: -1) - baseMonth
    }

    static func hasCaption(_ index: Int) -> Bool {
        month(index, day: -1) != month(index, day: 6)
    }

    static func key(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func dayIndex(_ key: String) -> Int? {
        let components = key.split(separator: "-", omittingEmptySubsequences: false)
        guard key.utf8.count == 10, components.count == 3,
              let year = Int(components[0]), let month = Int(components[1]), let day = Int(components[2]),
              let date = calendar.date(from: DateComponents(year: year, month: month, day: day)),
              self.key(date) == key
        else { return nil }
        let index = Int(date.timeIntervalSince(origin) / Self.day)
        return (0 ..< weekCount * 7).contains(index) ? index : nil
    }
}
