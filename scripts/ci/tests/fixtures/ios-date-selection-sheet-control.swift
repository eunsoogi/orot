#if canImport(CoreGraphics)
    import CoreGraphics
#endif
import Foundation

/// Host check for the shared date-selection sheet without UIKit.
/// Civil days must survive every device time zone, caller bounds must hold,
/// and every month title, weekday and spoken day must come from the app
/// language tag rather than the process (system) language. The runner launches
/// this with several `-AppleLanguages` and `-AppleLocale` combinations.
@main
struct DateSelectionSheetControl {
    static func main() {
        checkCivilDays()
        checkRequests()
        checkActionPlacement()
        checkCompactHeaderFit()
        checkMenuOwnership()
        checkPages()
        checkEraBoundary()
        print("Date selection sheet host check passed for system locale \(Locale.current.identifier)")
    }

    static func checkCivilDays() {
        for value in ["0000-01-01", "0000-02-29", "0004-02-29", "1582-10-10", "1900-02-28", "2000-02-29", "2024-02-29", "9999-12-31"] {
            precondition(CivilDay(string: value)?.string == value, "Changed \(value)")
        }
        for value in ["0100-02-29", "1500-02-29", "1900-02-29", "2023-02-29", "2024-04-31", "2024-4-01", "+024-04-01", ""] {
            precondition(CivilDay(string: value) == nil, "Accepted \(value)")
        }
        // Proleptic Gregorian weekdays (1 = Sunday), with no Julian cutover.
        let weekdays = ["2026-12-01": 3, "2026-12-06": 1, "2000-01-01": 7, "1582-10-10": 1, "0000-01-01": 7, "9999-12-31": 6]
        for (value, weekday) in weekdays {
            precondition(CivilDay(string: value)!.weekday == weekday, "Weekday of \(value)")
        }
        for zone in ["Pacific/Kiritimati", "America/Los_Angeles", "Asia/Seoul"] {
            let instant = Date(timeIntervalSince1970: 1_796_558_400) // 2026-12-06T12:00:00Z
            let today = CivilDay.today(now: instant, timeZone: TimeZone(identifier: zone)!)!
            precondition(today.string == (zone == "Pacific/Kiritimati" ? "2026-12-07" : "2026-12-06"), "Today in \(zone)")
        }
        precondition(CalendarMonth(year: 2026, month: 12)!.adding(months: 1) == CalendarMonth(year: 2027, month: 1))
        precondition(CalendarMonth(year: 0, month: 1)!.adding(months: -1) == nil)
    }

    /// Conversation drafts pass inclusive bounds; history and document dates pass none.
    static func checkRequests() {
        let full = CivilDay.earliest ... CivilDay.latest
        precondition(DateSelectionSheetDate.bounds(minimum: nil, maximum: nil) == full)
        precondition(DateSelectionSheetDate.bounds(minimum: "", maximum: "") == full)
        precondition(DateSelectionSheetDate.bounds(minimum: "2035-06-07", maximum: "2035-06-01") == nil, "Reversed bounds")
        precondition(DateSelectionSheetDate.bounds(minimum: "2035-02-29", maximum: nil) == nil, "Invalid bound")
        let bounds = DateSelectionSheetDate.bounds(minimum: "2035-06-01", maximum: "2035-06-07")!
        let day = { (value: String) in CivilDay(string: value)! }
        let today = day("2026-12-06")
        precondition(DateSelectionSheetDate.initial(value: "", suggested: "2035-06-01", today: today, bounds: bounds) == day("2035-06-01"))
        precondition(DateSelectionSheetDate.initial(value: "", suggested: nil, today: today, bounds: bounds) == day("2035-06-01"))
        precondition(DateSelectionSheetDate.initial(value: "2035-06-04", suggested: "2035-06-01", today: today, bounds: bounds) == day("2035-06-04"))
        precondition(DateSelectionSheetDate.initial(value: "", suggested: nil, today: today, bounds: full) == today)
        // An empty value is not "today": the caller's first day wins even when today is selectable.
        let around = day("2026-11-23") ... day("2026-12-14")
        precondition(DateSelectionSheetDate.initial(value: "", suggested: "2026-11-23", today: day("2026-12-07"), bounds: around) == day("2026-11-23"))
        // Reopening a date-and-time draft keeps its day.
        precondition(DateSelectionSheetDate.initial(value: "", suggested: "2024-02-29", today: day("2026-12-07"), bounds: full) == day("2024-02-29"))
        // A past range opens inside the range, not on today.
        let past = day("2024-02-28") ... day("2024-03-01")
        precondition(DateSelectionSheetDate.initial(value: "", suggested: nil, today: day("2026-12-07"), bounds: past) == day("2024-03-01"))
        precondition(DateSelectionSheetDate.decision(hasOriginal: true, changed: false, selected: day("2024-02-29"), bounds: full) == .keep)
        precondition(DateSelectionSheetDate.decision(hasOriginal: true, changed: true, selected: day("2024-02-29"), bounds: full) == .commit("2024-02-29"))
        precondition(DateSelectionSheetDate.decision(hasOriginal: false, changed: false, selected: day("2035-06-01"), bounds: bounds) == .commit("2035-06-01"))
        precondition(DateSelectionSheetDate.decision(hasOriginal: false, changed: true, selected: day("2035-05-31"), bounds: bounds) == .invalid)
        precondition(DateSelectionSheetDate.decision(hasOriginal: false, changed: true, selected: day("2035-06-08"), bounds: bounds) == .invalid)
    }

    /// A real side does not vanish just because its calendar or two controls no longer fit.
    static func checkActionPlacement() {
        let bounds = CGRect(x: 0, y: 0, width: 375, height: 700)
        for side in ["left", "right"] {
            let rail = DateSelectionSheetRail([
                "side": side, "laneWidth": 64, "railRightInset": 16, "top": 40, "bottom": 24,
                "windowWidth": 375, "windowHeight": 700,
            ])!
            let keyboardX: CGFloat = side == "left" ? 0 : 311
            func resolve(host: CGRect = bounds, keyboard: CGRect? = nil) -> DateSelectionSheetActionPlacement? {
                DateSelectionSheetActionPlacement(
                    rail: rail, windowFrame: bounds, hostFrame: host, hostBounds: host, safe: host,
                    controlSize: 48, contiguousHeight: 108, dockedKeyboard: keyboard,
                )
            }
            let normal = resolve()!
            precondition(normal.side.rawValue == side && normal.capacity == .direct && normal.reserved == 64)
            precondition(bounds.width - normal.reserved == 311, "Keep the measured side even below the 320pt calendar fit")
            let keyboardAt = { (y: CGFloat) in CGRect(x: keyboardX, y: y, width: 64, height: 700 - y) }
            precondition(resolve(keyboard: keyboardAt(148))?.capacity == .direct, "Exactly two safe targets fit")
            precondition(resolve(keyboard: keyboardAt(147))?.capacity == .overflow, "One target keeps both actions reachable")
            precondition(resolve(keyboard: keyboardAt(88))?.capacity == .overflow)
            precondition(resolve(keyboard: keyboardAt(87))?.capacity == .unavailable, "Do not mount an obscured target")
            precondition(resolve(keyboard: keyboardAt(20))?.bottom == 660)
            let keyboardAway = CGRect(x: side == "left" ? 64 : 0, y: 88, width: 311, height: 612)
            precondition(resolve(keyboard: keyboardAway)?.capacity == .direct, "Vertical changes away from the rail do not reduce capacity")
            precondition(resolve(host: CGRect(x: 0, y: 50, width: 375, height: 650)) == nil, "A non-window host cannot own the rail")
        }
        precondition(DateSelectionSheetRail(nil) == nil, "Missing proof cannot invent a sidebar")
        let narrow = DateSelectionSheetRail([
            "side": "right", "laneWidth": 50, "railRightInset": 8, "top": 40, "bottom": 24,
            "windowWidth": 375, "windowHeight": 700,
        ])!
        precondition(DateSelectionSheetActionPlacement(
            rail: narrow, windowFrame: bounds, hostFrame: bounds, hostBounds: bounds, safe: bounds,
            controlSize: 48, contiguousHeight: 108,
        )?.capacity == .unavailable, "Side ownership does not make a reserved-width obstruction tappable")
    }

    /// The month keeps the line of the buttons while 120 pt are left for its title.
    static func checkCompactHeaderFit() {
        func fit(_ surface: CGFloat, besideTitle: CGFloat = 104) -> DateSelectionHeaderPlacement {
            DateSelectionHeaderPlacement(
                surfaceWidth: surface, calendarWidth: min(440, surface - 12), besideTitle: besideTitle, actions: 2,
            )
        }
        // 20 pt, two 44 pt buttons and two 8 pt gaps, less the 6 pt outside the calendar.
        precondition(fit(390).sharesLine && fit(390).room == 118)
        precondition(fit(354).sharesLine && !fit(353).sharesLine && fit(353).room == 0)
        precondition(fit(320, besideTitle: 0).sharesLine, "Stacked arrows leave the whole row to the title")
        precondition(fit(669).room == 9.5, "A calendar in the middle of a wide sheet needs less")
        precondition(fit(900).sharesLine && fit(900).room == 0)
    }

    static func checkMenuOwnership() {
        var owner = DateSelectionSheetMenuOwnership()
        precondition(!owner.isActive)
        let first = owner.begin()
        precondition(owner.matches(first))
        owner.retire()
        precondition(!owner.matches(first), "A hidden or removed control retires its menu")
        let replacement = owner.begin()
        precondition(owner.matches(replacement))
        precondition(!owner.matches(first), "The same action ID cannot revive an old menu")
        let refreshed = owner.begin()
        precondition(owner.matches(refreshed) && !owner.matches(replacement))
    }

    /// The tag decides every visible and spoken calendar string whatever the process locale is.
    static func checkPages() {
        let day = { (value: String) in CivilDay(string: value)! }
        let cases: [(tag: String?, title: String, weekdays: [String], spokenWeekdays: [String], spoken: String)] = [
            ("ko-KR", "2026년 12월", ["일", "월", "화", "수", "목", "금", "토"],
             ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"], "2026년 12월 6일 일요일"),
            ("en-US", "December 2026", ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"],
             ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], "Sunday, December 6, 2026"),
            (nil, "2026년 12월", ["일", "월", "화", "수", "목", "금", "토"],
             ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"], "2026년 12월 6일 일요일"),
        ]
        for item in cases {
            let name = item.tag ?? "fallback"
            let locale = DateSelectionSheetLocale.locale(item.tag)
            let page = DateSelectionMonthPage(
                month: CalendarMonth(year: 2026, month: 12)!, selected: day("2026-12-06"), today: day("2026-12-07"),
                bounds: day("2026-12-03") ... day("2027-01-10"), locale: locale,
            )
            precondition(page.title == item.title, "Title \(page.title) for \(name)")
            precondition(page.weekdays.map(\.text) == item.weekdays, "Weekdays \(page.weekdays) for \(name)")
            precondition(page.weekdays.map(\.accessibilityLabel) == item.spokenWeekdays, "Spoken weekdays for \(name)")
            // December 2026 starts on Tuesday: two leading blanks, 31 days, two trailing blanks.
            precondition(page.cells.count == 35 && page.cells[0] == nil && page.cells[1] == nil && page.cells[2]?.text == "1")
            let sixth = page.cells.compactMap(\.self).first { $0.day == day("2026-12-06") }!
            precondition(sixth.accessibilityLabel == item.spoken, "Spoken day \(sixth.accessibilityLabel) for \(name)")
            precondition(sixth.isSelected && sixth.isEnabled && !sixth.isToday)
            let enabled = page.cells.compactMap(\.self).filter(\.isEnabled).map(\.day.day)
            precondition(enabled == Array(3 ... 31), "Days before the lower bound are disabled for \(name)")
            precondition(page.cells.compactMap(\.self).first { $0.isToday }?.day == day("2026-12-07"))
            precondition(!page.canShowPrevious && page.canShowNext, "December has no earlier selectable month")
            let january = DateSelectionMonthPage(
                month: CalendarMonth(year: 2027, month: 1)!, selected: nil, today: nil,
                bounds: day("2026-12-03") ... day("2027-01-10"), locale: locale,
            )
            precondition(january.canShowPrevious && !january.canShowNext, "January is the last selectable month")
            precondition(january.cells.compactMap(\.self).filter(\.isEnabled).count == 10)
            let text = DateSelectionText(locale: locale)
            precondition(text.monthName(12) == (name == "en-US" ? "December" : "12월"))
            precondition(text.yearName(2026) == (name == "en-US" ? "2026" : "2026년"))
            // Historical days read as the stored proleptic value, not a Julian date.
            precondition(text.spokenDay(day("1500-03-01")).contains(name == "en-US" ? "March 1, 1500" : "1500년 3월 1일"))
        }
    }

    /// ISO 0000 (1 BC) and 0001 (AD 1) both format as year 1; the first supported
    /// year names its era on screen, in the year wheel and in spoken days.
    static func checkEraBoundary() {
        let day = { (value: String) in CivilDay(string: value)! }
        let cases: [(tag: String, titles: [String], years: [String], spoken: [String])] = [
            ("ko-KR", ["기원전 1년 1월", "1년 1월"], ["기원전 1년", "1년"],
             ["기원전 1년 2월 29일 화요일", "1년 2월 28일 수요일"]),
            ("en-US", ["January 1 Before Christ", "January 1"], ["1 Before Christ", "1"],
             ["Tuesday, February 29, 1 Before Christ", "Wednesday, February 28, 1"]),
        ]
        for item in cases {
            let text = DateSelectionText(locale: DateSelectionSheetLocale.locale(item.tag))
            let titles = [0, 1].map { text.monthTitle(CalendarMonth(year: $0, month: 1)!) }
            precondition(titles == item.titles, "\(item.tag) era titles \(titles)")
            let years = [0, 1].map { text.yearName($0) }
            precondition(years == item.years, "\(item.tag) era years \(years)")
            let spoken = [day("0000-02-29"), day("0001-02-28")].map { text.spokenDay($0) }
            precondition(spoken == item.spoken, "\(item.tag) era spoken days \(spoken)")
            precondition(Set(titles).count == 2 && Set(years).count == 2)
            // The stored value is untouched: the range still starts at 0000-01-01.
            let page = DateSelectionMonthPage(
                month: CalendarMonth(year: 0, month: 2)!, selected: day("0000-02-29"), today: nil,
                bounds: CivilDay.earliest ... CivilDay.latest, locale: text.locale,
            )
            precondition(page.title == text.monthTitle(CalendarMonth(year: 0, month: 2)!) && page.canShowPrevious && page.canShowNext)
            precondition(page.cells.compactMap(\.self).last?.day.string == "0000-02-29")
        }
    }
}
