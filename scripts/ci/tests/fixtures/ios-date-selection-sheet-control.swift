import Foundation

/// Host check for the shared date-selection sheet without UIKit.
/// Civil dates must survive every device time zone, caller bounds must hold,
/// and the display locale must come from the app language tag rather than the
/// process (system) language. The runner launches this with several
/// `-AppleLanguages` and `-AppleLocale` combinations.
@main
struct DateSelectionSheetControl {
    static func main() {
        checkCivilDates()
        checkBounds()
        checkLocale()
        print("Date selection sheet host check passed for system locale \(Locale.current.identifier)")
    }

    static func checkCivilDates() {
        for zone in ["Pacific/Kiritimati", "America/Los_Angeles", "Asia/Seoul"] {
            NSTimeZone.default = TimeZone(identifier: zone)!
            for value in ["0000-01-01", "0000-02-29", "0001-01-01", "0004-02-29", "0100-02-28", "1583-01-01", "1900-02-28", "2000-02-29", "2024-02-29", "2024-03-01", "9999-12-31"] {
                guard let date = DateSelectionSheetDate.initial(value) else { fatalError("Missing \(value) in \(zone)") }
                precondition(DateSelectionSheetDate.string(date) == value, "Changed \(value) in \(zone)")
            }
            for value in ["0100-02-29", "1500-02-29", "1900-02-29", "2023-02-29", "2024-04-31"] {
                precondition(DateSelectionSheetDate.initial(value) == nil, "Accepted \(value) in \(zone)")
            }
            let fallback = DateSelectionSheetDate.initial("2024-02-29")!
            precondition(DateSelectionSheetDate.decision(hasOriginal: true, changed: false, selected: fallback) == .keep)
            precondition(DateSelectionSheetDate.decision(hasOriginal: true, changed: true, selected: fallback) == .commit("2024-02-29"))
            let julianLeap = DateSelectionSheetDate.calendar.date(from: DateComponents(year: 1500, month: 2, day: 29, hour: 12))!
            if DateSelectionSheetDate.calendar.component(.day, from: julianLeap) == 29 {
                precondition(DateSelectionSheetDate.decision(hasOriginal: false, changed: true, selected: julianLeap) == .invalid)
            }
            if let cutover = DateSelectionSheetDate.initial("1582-10-10") {
                precondition(DateSelectionSheetDate.string(cutover) == "1582-10-10")
            }
        }
    }

    /// Conversation date drafts pass inclusive bounds; history and document dates pass none.
    static func checkBounds() {
        precondition(DateSelectionSheetDate.bounds(minimum: nil, maximum: nil) == .full)
        precondition(DateSelectionSheetDate.bounds(minimum: "", maximum: "") == .full)
        precondition(DateSelectionSheetDate.bounds(minimum: "2035-06-07", maximum: "2035-06-01") == nil, "Reversed bounds")
        precondition(DateSelectionSheetDate.bounds(minimum: "2035-02-29", maximum: nil) == nil, "Invalid bound")
        let bounds = DateSelectionSheetDate.bounds(minimum: "2035-06-01", maximum: "2035-06-07")!
        let first = DateSelectionSheetDate.initial("2035-06-01")!
        let last = DateSelectionSheetDate.initial("2035-06-07")!
        let before = DateSelectionSheetDate.initial("2035-05-31")!
        let after = DateSelectionSheetDate.initial("2035-06-08")!
        precondition(DateSelectionSheetDate.decision(hasOriginal: false, changed: false, selected: first, bounds: bounds) == .commit("2035-06-01"))
        precondition(DateSelectionSheetDate.decision(hasOriginal: false, changed: true, selected: last, bounds: bounds) == .commit("2035-06-07"))
        precondition(DateSelectionSheetDate.decision(hasOriginal: false, changed: true, selected: before, bounds: bounds) == .invalid)
        precondition(DateSelectionSheetDate.decision(hasOriginal: false, changed: true, selected: after, bounds: bounds) == .invalid)
        precondition(bounds.clamp(before) == first && bounds.clamp(after) == last)
        if let today = DateSelectionSheetDate.today(within: bounds) {
            precondition(bounds.contains(today), "Today must open inside the caller's bounds")
        }
    }

    /// The tag decides month, year and weekday names whatever the process locale is.
    static func checkLocale() {
        let december = DateSelectionSheetDate.initial("2026-12-06")!
        let cases: [(tag: String?, month: String, weekdays: [String])] = [
            ("ko-KR", "2026년 12월", ["일", "월", "화", "수", "목", "금", "토"]),
            ("en-US", "December 2026", ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]),
            (nil, "2026년 12월", ["일", "월", "화", "수", "목", "금", "토"]),
        ]
        for item in cases {
            let locale = DateSelectionSheetLocale.locale(item.tag)
            let calendar = DateSelectionSheetLocale.calendar(for: locale)
            let formatter = DateFormatter()
            formatter.calendar = calendar
            formatter.locale = locale
            formatter.timeZone = calendar.timeZone
            formatter.setLocalizedDateFormatFromTemplate("yMMMM")
            let month = formatter.string(from: december)
            precondition(month == item.month, "Month title \(month) for \(item.tag ?? "fallback")")
            precondition(calendar.shortStandaloneWeekdaySymbols == item.weekdays, "Weekdays \(calendar.shortStandaloneWeekdaySymbols) for \(item.tag ?? "fallback")")
            precondition(calendar.firstWeekday == 1, "Weeks start on Sunday for \(item.tag ?? "fallback")")
            // Only display changes; the value calendar stays UTC Gregorian.
            precondition(calendar.timeZone == DateSelectionSheetDate.calendar.timeZone)
            precondition(calendar.identifier == .gregorian)
            formatter.setLocalizedDateFormatFromTemplate("yMMMMdEEEE")
            let spoken = formatter.string(from: december)
            let expected = item.month.hasPrefix("2026년") ? "2026년 12월 6일 일요일" : "Sunday, December 6, 2026"
            precondition(spoken == expected, "Spoken day \(spoken) for \(item.tag ?? "fallback")")
        }
    }
}
