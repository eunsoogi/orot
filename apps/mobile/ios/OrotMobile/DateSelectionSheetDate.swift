import Foundation

/// Civil-date rules for the shared date-selection sheet.
/// Uses UTC calendar components, never an ISO timestamp, to preserve the selected civil day.
enum DateSelectionSheetDate {
    enum Decision: Equatable {
        case keep
        case commit(String)
        case invalid
    }

    /// Inclusive day range a caller allows. Both ends are noon UTC of a civil day.
    struct Bounds: Equatable {
        let minimum: Date
        let maximum: Date

        static let full = Bounds(minimum: DateSelectionSheetDate.minimum, maximum: DateSelectionSheetDate.maximum)

        func contains(_ date: Date) -> Bool {
            date >= minimum && date <= maximum
        }

        func clamp(_ date: Date) -> Date {
            min(max(date, minimum), maximum)
        }
    }

    static var calendar: Calendar {
        var result = Calendar(identifier: .gregorian)
        result.timeZone = TimeZone(secondsFromGMT: 0)!
        return result
    }

    // Era 0, year 1 represents ISO year 0000; older eras are outside the form's four-digit contract.
    static let minimum = componentsDate(year: 0, month: 1, day: 1)!
    static let maximum = componentsDate(year: 9999, month: 12, day: 31)!

    private static func componentsDate(year: Int, month: Int, day: Int) -> Date? {
        calendar.date(from: DateComponents(era: year == 0 ? 0 : 1, year: year == 0 ? 1 : year, month: month, day: day, hour: 12))
    }

    /// Today's civil day in the device time zone, kept inside the caller's bounds.
    static func today(within bounds: Bounds = .full) -> Date? {
        #if OROT_TESTS && targetEnvironment(simulator)
            // A fixed initial month lets the UI test select real SDK calendar days deterministically.
            if let fixture = UserDefaults.standard.string(forKey: "OROT_TEST_MANUAL_HISTORY_DATE"), !fixture.isEmpty {
                return initial(fixture).map(bounds.clamp)
            }
        #endif
        var localGregorian = Calendar(identifier: .gregorian)
        localGregorian.timeZone = .current
        let today = localGregorian.dateComponents([.year, .month, .day], from: Date())
        guard let year = today.year, let month = today.month, let day = today.day else { return nil }
        return componentsDate(year: year, month: month, day: day).map(bounds.clamp)
    }

    /// Parses an exact `YYYY-MM-DD`; an empty value means today.
    static func initial(_ value: String) -> Date? {
        if value.isEmpty {
            return today()
        }
        let pieces = value.split(separator: "-", omittingEmptySubsequences: false)
        guard pieces.count == 3, pieces[0].count == 4, pieces[1].count == 2, pieces[2].count == 2,
              let year = Int(pieces[0]), let month = Int(pieces[1]), let day = Int(pieces[2]),
              valid(year: year, month: month, day: day),
              let date = componentsDate(year: year, month: month, day: day),
              date >= minimum, date <= maximum, string(date) == value
        else { return nil }
        return date
    }

    /// Missing bounds fall back to the full range; malformed or reversed bounds make the request unusable.
    static func bounds(minimum lower: String?, maximum upper: String?) -> Bounds? {
        func parse(_ value: String?, fallback: Date) -> Date? {
            guard let value, !value.isEmpty else { return fallback }
            return initial(value)
        }
        guard let low = parse(lower, fallback: Self.minimum), let high = parse(upper, fallback: Self.maximum),
              low <= high
        else { return nil }
        return Bounds(minimum: low, maximum: high)
    }

    static func string(_ date: Date) -> String? {
        let parts = calendar.dateComponents([.era, .year, .month, .day], from: date)
        guard let era = parts.era, let componentYear = parts.year,
              let month = parts.month, let day = parts.day else { return nil }
        let year = era == 0 ? 1 - componentYear : componentYear
        guard valid(year: year, month: month, day: day) else { return nil }
        return String(format: "%04d-%02d-%02d", year, month, day)
    }

    /// An untouched existing value is authoritative even if the system picker clamps its displayed date.
    /// A changed or new selection is committed only inside the caller's bounds.
    static func decision(hasOriginal: Bool, changed: Bool, selected: Date, bounds: Bounds = .full) -> Decision {
        if hasOriginal, !changed {
            return .keep
        }
        guard let value = string(selected), let day = initial(value), bounds.contains(day) else { return .invalid }
        return .commit(value)
    }

    /// The persisted contract uses proleptic Gregorian dates even when UIKit displays historical Julian days.
    private static func valid(year: Int, month: Int, day: Int) -> Bool {
        guard (0 ... 9999).contains(year), (1 ... 12).contains(month) else { return false }
        let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
        let days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        return (1 ... days[month - 1]).contains(day)
    }
}

/// Display language of the system calendar in the date-selection sheet.
///
/// UIKit otherwise derives month names, weekday labels and VoiceOver names from
/// `Locale.current`, which follows the bundle localization and the system
/// language rather than the app language (an English bundle on a Korean phone
/// shows "December 2026"). React Native passes the app language tag with every
/// request; only display changes, never the UTC civil-date calendar used for values.
enum DateSelectionSheetLocale {
    /// The app's default language when a request carries no usable tag.
    static let fallbackIdentifier = "ko-KR"

    static func locale(_ identifier: String?) -> Locale {
        guard let identifier, !identifier.isEmpty else { return Locale(identifier: fallbackIdentifier) }
        return Locale(identifier: identifier)
    }

    /// The value calendar with only its display locale replaced.
    static func calendar(for locale: Locale) -> Calendar {
        var result = DateSelectionSheetDate.calendar
        result.locale = locale
        return result
    }
}
