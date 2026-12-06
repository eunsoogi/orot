import Foundation

/// A proleptic Gregorian civil day. The shared date sheet works only with these
/// values, never with instants, so no device time zone can move a selected day.
struct CivilDay: Comparable, Hashable {
    let year: Int
    let month: Int
    let day: Int

    init?(year: Int, month: Int, day: Int) {
        guard (0 ... 9999).contains(year), (1 ... 12).contains(month),
              (1 ... CivilDay.days(year: year, month: month)).contains(day)
        else { return nil }
        self.year = year
        self.month = month
        self.day = day
    }

    /// Parses exactly `YYYY-MM-DD`.
    init?(string value: String) {
        let pieces = value.split(separator: "-", omittingEmptySubsequences: false)
        guard pieces.count == 3, pieces[0].count == 4, pieces[1].count == 2, pieces[2].count == 2,
              pieces.allSatisfy({ $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }),
              let year = Int(pieces[0]), let month = Int(pieces[1]), let day = Int(pieces[2])
        else { return nil }
        self.init(year: year, month: month, day: day)
    }

    static let earliest = CivilDay(year: 0, month: 1, day: 1)!
    static let latest = CivilDay(year: 9999, month: 12, day: 31)!

    var string: String {
        String(format: "%04d-%02d-%02d", year, month, day)
    }

    /// 1 is Sunday and 7 is Saturday, computed without a historical Julian cutover.
    var weekday: Int {
        // Sakamoto's method on the proleptic Gregorian calendar.
        let offsets = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]
        let shifted = month < 3 ? year - 1 : year
        let floorDiv = { (value: Int, divisor: Int) in Int((Double(value) / Double(divisor)).rounded(.down)) }
        let index = (shifted + floorDiv(shifted, 4) - floorDiv(shifted, 100) + floorDiv(shifted, 400)
            + offsets[month - 1] + day) % 7
        return (index + 7) % 7 + 1
    }

    static func < (lhs: CivilDay, rhs: CivilDay) -> Bool {
        (lhs.year, lhs.month, lhs.day) < (rhs.year, rhs.month, rhs.day)
    }

    static func days(year: Int, month: Int) -> Int {
        let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
        return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    }

    /// Today's civil day in the device time zone.
    static func today(now: Date = Date(), timeZone: TimeZone = .current) -> CivilDay? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: now)
        guard let year = parts.year, let month = parts.month, let day = parts.day else { return nil }
        return CivilDay(year: year, month: month, day: day)
    }
}

/// One displayed month of the shared date sheet.
struct CalendarMonth: Comparable, Hashable {
    let year: Int
    let month: Int

    init(_ day: CivilDay) {
        year = day.year
        month = day.month
    }

    init?(year: Int, month: Int) {
        guard CivilDay(year: year, month: month, day: 1) != nil else { return nil }
        self.year = year
        self.month = month
    }

    var first: CivilDay {
        CivilDay(year: year, month: month, day: 1)!
    }

    var last: CivilDay {
        CivilDay(year: year, month: month, day: CivilDay.days(year: year, month: month))!
    }

    func adding(months: Int) -> CalendarMonth? {
        let index = year * 12 + (month - 1) + months
        return CalendarMonth(year: index / 12, month: index % 12 + 1)
    }

    static func < (lhs: CalendarMonth, rhs: CalendarMonth) -> Bool {
        (lhs.year, lhs.month) < (rhs.year, rhs.month)
    }
}

/// Fixed copy React Native sends with the app language; the sheet never reads
/// the bundle or system language for any visible or spoken text.
struct DateSelectionLabels {
    let locale: Locale
    let previousMonth: String
    let nextMonth: String
    let chooseMonthYear: String
}

/// Everything the month grid shows or speaks, derived from the app language.
/// Kept free of UIKit so host tests can check every string and state.
struct DateSelectionMonthPage {
    struct Weekday: Equatable {
        let text: String
        let accessibilityLabel: String
    }

    struct Cell: Equatable {
        let day: CivilDay
        let text: String
        let accessibilityLabel: String
        let isEnabled: Bool
        let isSelected: Bool
        let isToday: Bool
    }

    let month: CalendarMonth
    let title: String
    let weekdays: [Weekday]
    /// Seven entries per week; `nil` fills days outside this month.
    let cells: [Cell?]
    let canShowPrevious: Bool
    let canShowNext: Bool

    init(month: CalendarMonth, selected: CivilDay?, today: CivilDay?, bounds: ClosedRange<CivilDay>, locale: Locale) {
        self.month = month
        let format = DateSelectionText(locale: locale)
        title = format.monthTitle(month)
        weekdays = format.weekdays()
        let leading = month.first.weekday - 1
        var cells: [Cell?] = Array(repeating: nil, count: leading)
        for number in 1 ... CivilDay.days(year: month.year, month: month.month) {
            let day = CivilDay(year: month.year, month: month.month, day: number)!
            cells.append(Cell(
                day: day, text: format.dayNumber(day), accessibilityLabel: format.spokenDay(day),
                isEnabled: bounds.contains(day), isSelected: day == selected, isToday: day == today,
            ))
        }
        cells += Array(repeating: nil, count: (7 - cells.count % 7) % 7)
        self.cells = cells
        canShowPrevious = month.first > bounds.lowerBound
        canShowNext = month.last < bounds.upperBound
    }
}

/// Locale-dependent formatting for the grid. The formatter calendar is
/// proleptic Gregorian in UTC so historical days read as the stored value.
struct DateSelectionText {
    let locale: Locale
    private let calendar: Calendar

    init(locale: Locale) {
        self.locale = locale
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        calendar.locale = locale
        calendar.firstWeekday = 1
        self.calendar = calendar
    }

    private func formatter(_ template: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.locale = locale
        formatter.timeZone = calendar.timeZone
        // Without this, Foundation switches to the Julian calendar before 1582-10-15.
        formatter.gregorianStartDate = .distantPast
        formatter.setLocalizedDateFormatFromTemplate(template)
        return formatter
    }

    /// Noon UTC of the civil day, from proleptic day arithmetic. `Calendar.date(from:)`
    /// would apply the Julian calendar before 1582 and shift historical days.
    private func date(_ day: CivilDay) -> Date {
        // Days from 1970-01-01 (Hinnant's days_from_civil).
        let year = day.month <= 2 ? day.year - 1 : day.year
        let era = (year >= 0 ? year : year - 399) / 400
        let yearOfEra = year - era * 400
        let shiftedMonth = (day.month + 9) % 12
        let dayOfYear = (153 * shiftedMonth + 2) / 5 + day.day - 1
        let dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear
        let days = era * 146_097 + dayOfEra - 719_468
        return Date(timeIntervalSince1970: TimeInterval(days) * 86400 + 43200)
    }

    /// ISO year 0000 is 1 BC, which formats as year 1 like 0001. Only that year names
    /// its era ("기원전" / "Before Christ") so the two read and look different.
    private func template(_ base: String, year: Int) -> String {
        year == 0 ? "GGGG" + base : base
    }

    func monthTitle(_ month: CalendarMonth) -> String {
        formatter(template("yMMMM", year: month.year)).string(from: date(month.first))
    }

    func monthName(_ month: Int) -> String {
        calendar.standaloneMonthSymbols[month - 1]
    }

    func yearName(_ year: Int) -> String {
        formatter(template("y", year: year)).string(from: date(CivilDay(year: year, month: 7, day: 1)!))
    }

    func spokenDay(_ day: CivilDay) -> String {
        formatter(template("yMMMMdEEEE", year: day.year)).string(from: date(day))
    }

    func dayNumber(_ day: CivilDay) -> String {
        let formatter = NumberFormatter()
        formatter.locale = locale
        return formatter.string(from: day.day as NSNumber) ?? String(day.day)
    }

    /// Sunday first. English short names follow the system calendar's capitals.
    func weekdays() -> [DateSelectionMonthPage.Weekday] {
        zip(calendar.shortStandaloneWeekdaySymbols, calendar.standaloneWeekdaySymbols).map { short, full in
            DateSelectionMonthPage.Weekday(text: short.uppercased(with: locale), accessibilityLabel: full)
        }
    }
}
