import Foundation

/// Request rules for the shared date-selection sheet, in civil days only.
enum DateSelectionSheetDate {
    enum Decision: Equatable {
        case keep
        case commit(String)
        case invalid
    }

    /// Missing or empty bounds mean 0000-01-01 through 9999-12-31; malformed or
    /// reversed bounds make the request unusable.
    static func bounds(minimum lower: String?, maximum upper: String?) -> ClosedRange<CivilDay>? {
        func parse(_ value: String?, fallback: CivilDay) -> CivilDay? {
            guard let value, !value.isEmpty else { return fallback }
            return CivilDay(string: value)
        }
        guard let low = parse(lower, fallback: .earliest), let high = parse(upper, fallback: .latest),
              low <= high
        else { return nil }
        return low ... high
    }

    /// Today's civil day in the device time zone.
    static func today() -> CivilDay? {
        #if OROT_TESTS && targetEnvironment(simulator)
            // A fixed initial month lets the UI test select real calendar days deterministically.
            if let fixture = UserDefaults.standard.string(forKey: "OROT_TEST_MANUAL_HISTORY_DATE"),
               let day = CivilDay(string: fixture)
            {
                return day
            }
        #endif
        return CivilDay.today()
    }

    /// The day shown first: the existing value, else the caller's suggestion, else today, inside the bounds.
    /// An existing value outside the bounds is still shown; it stays authoritative until the user changes it.
    static func initial(value: String, suggested: String?, today: CivilDay?, bounds: ClosedRange<CivilDay>) -> CivilDay {
        if let existing = CivilDay(string: value) {
            return existing
        }
        let fallback = suggested.flatMap(CivilDay.init(string:)) ?? today ?? bounds.lowerBound
        return min(max(fallback, bounds.lowerBound), bounds.upperBound)
    }

    /// An untouched existing value is authoritative; a changed or new day commits only inside the bounds.
    static func decision(hasOriginal: Bool, changed: Bool, selected: CivilDay?, bounds: ClosedRange<CivilDay>) -> Decision {
        if hasOriginal, !changed {
            return .keep
        }
        guard let selected, bounds.contains(selected) else { return .invalid }
        return .commit(selected.string)
    }
}

/// Display locale for the sheet, from the app language tag sent by React Native.
/// The bundle and system languages never decide sheet text.
enum DateSelectionSheetLocale {
    /// The app's default language when a request carries no usable tag.
    static let fallbackIdentifier = "ko-KR"

    static func locale(_ identifier: String?) -> Locale {
        guard let identifier, !identifier.isEmpty else { return Locale(identifier: fallbackIdentifier) }
        return Locale(identifier: identifier)
    }
}
