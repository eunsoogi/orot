import UIKit

/// Builds the shipping month grid with real UIKit objects (Mac Catalyst, no
/// Simulator) and reads back what VoiceOver and the screen receive: visible text,
/// accessibility labels, values, traits and enabled state. The runner launches it
/// under English and Korean system languages; the app language comes only from the
/// locale and copy passed in, as React Native sends them.
@main
struct DateSelectionCalendarViewHostRegression {
    static let korean = DateSelectionCalendarCopy(
        previousMonth: "이전 달", nextMonth: "다음 달", chooseMonthYear: "월과 연도 선택",
        expanded: "펼쳐짐", collapsed: "접힘", today: "오늘", monthColumn: "월", yearColumn: "연도",
    )
    static let english = DateSelectionCalendarCopy(
        previousMonth: "Previous month", nextMonth: "Next month", chooseMonthYear: "Choose month and year",
        expanded: "Expanded", collapsed: "Collapsed", today: "Today", monthColumn: "Month", yearColumn: "Year",
    )

    @MainActor
    static func main() {
        check(tag: "ko-KR", copy: korean, title: "2026년 12월", next: "2027년 1월",
              weekdays: ["일", "월", "화", "수", "목", "금", "토"], spokenSunday: "일요일",
              spokenDay: "2026년 12월 6일 일요일", month: "12월", year: "2026년")
        check(tag: "en-US", copy: english, title: "December 2026", next: "January 2027",
              weekdays: ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"], spokenSunday: "Sunday",
              spokenDay: "Sunday, December 6, 2026", month: "December", year: "2026")
        checkEra(tag: "ko-KR", copy: korean, titles: ["기원전 1년 1월", "1년 1월"], years: ["기원전 1년", "1년"],
                 spoken: "기원전 1년 1월 1일 토요일")
        checkEra(tag: "en-US", copy: english, titles: ["January 1 Before Christ", "January 1"],
                 years: ["1 Before Christ", "1"], spoken: "Saturday, January 1, 1 Before Christ")
        print("Date selection calendar view host check passed for system locale \(Locale.current.identifier)")
    }

    static func day(_ value: String) -> CivilDay {
        CivilDay(string: value)!
    }

    @MainActor
    static func check(tag: String, copy: DateSelectionCalendarCopy, title: String, next: String, weekdays: [String],
                      spokenSunday: String, spokenDay: String, month: String, year: String)
    {
        let bounds = day("2026-12-03") ... day("2027-01-10")
        let view = DateSelectionCalendarView(
            selected: day("2026-12-06"), initial: day("2026-12-06"), bounds: bounds, today: day("2026-12-07"),
            locale: Locale(identifier: tag), copy: copy,
        )
        var selections: [CivilDay] = []
        view.onSelect = { selections.append($0) }

        // Month header and navigation buttons.
        precondition(view.titleButton.title(for: .normal) == title, "\(tag) title \(String(describing: view.titleButton.title(for: .normal)))")
        precondition(view.titleButton.accessibilityLabel == title && view.titleButton.accessibilityValue == copy.collapsed)
        precondition(view.titleButton.accessibilityHint == copy.chooseMonthYear)
        precondition(view.previousButton.accessibilityLabel == copy.previousMonth && view.nextButton.accessibilityLabel == copy.nextMonth)
        precondition(!view.previousButton.isEnabled && view.previousButton.accessibilityTraits.contains(.notEnabled),
                     "\(tag) no selectable month before December")
        precondition(view.nextButton.isEnabled && !view.nextButton.accessibilityTraits.contains(.notEnabled))

        // Weekday row: short text on screen, full names for VoiceOver.
        precondition(view.weekdayLabels.map(\.text) == weekdays, "\(tag) weekdays \(view.weekdayLabels.map(\.text))")
        precondition(view.weekdayLabels.first?.accessibilityLabel == spokenSunday)

        // Day cells: full spoken date, selected, today and unavailable states beyond color.
        precondition(view.dayButtons.count == 31)
        let sixth = button(view, "2026-12-06")
        precondition(sixth.accessibilityLabel == spokenDay, "\(tag) day \(String(describing: sixth.accessibilityLabel))")
        precondition(sixth.accessibilityTraits.contains(.selected) && sixth.accessibilityTraits.contains(.button))
        precondition(button(view, "2026-12-07").accessibilityValue == copy.today)
        let second = button(view, "2026-12-02")
        precondition(!second.isEnabled && second.accessibilityTraits.contains(.notEnabled), "\(tag) out-of-range day")
        tap(second)
        precondition(selections.isEmpty && view.selected == day("2026-12-06"), "\(tag) disabled day must not select")

        // Moving months never selects a day.
        tap(view.nextButton)
        precondition(view.month == CalendarMonth(year: 2027, month: 1) && view.titleButton.accessibilityLabel == next)
        precondition(selections.isEmpty && view.selected == day("2026-12-06"))
        precondition(!view.nextButton.isEnabled && view.previousButton.isEnabled, "\(tag) January is the last month")
        precondition(view.dayButtons.filter(\.isEnabled).count == 10)
        tap(view.nextButton)
        precondition(view.month == CalendarMonth(year: 2027, month: 1), "\(tag) cannot pass the last month")

        // Tapping an enabled day is the only selection.
        tap(button(view, "2027-01-05"))
        precondition(selections == [day("2027-01-05")] && view.selected == day("2027-01-05"))
        precondition(button(view, "2027-01-05").accessibilityTraits.contains(.selected))

        // Month and year wheel: app-language names, values and snapping into range.
        tap(view.titleButton)
        precondition(view.isChoosingMonth && view.titleButton.accessibilityValue == copy.expanded && !view.wheel.isHidden)
        precondition(view.grid.isHidden && view.weekdayRow.isHidden)
        precondition(view.wheel.accessibilityLabel == copy.chooseMonthYear)
        precondition(view.pickerView(view.wheel, accessibilityLabelForComponent: 0) == copy.monthColumn)
        precondition(view.pickerView(view.wheel, accessibilityLabelForComponent: 1) == copy.yearColumn)
        precondition(view.pickerView(view.wheel, titleForRow: 11, forComponent: 0) == month)
        precondition(view.pickerView(view.wheel, titleForRow: 0, forComponent: 1) == year)
        precondition(view.pickerView(view.wheel, numberOfRowsInComponent: 1) == 2)
        view.wheel.selectRow(5, inComponent: 0, animated: false) // June 2027 is past the upper bound.
        view.pickerView(view.wheel, didSelectRow: 5, inComponent: 0)
        precondition(view.month == CalendarMonth(year: 2027, month: 1), "\(tag) wheel snaps into range")
        precondition(view.selected == day("2027-01-05") && selections.count == 1, "\(tag) the wheel never selects a day")
        tap(view.titleButton)
        precondition(!view.isChoosingMonth && view.titleButton.accessibilityValue == copy.collapsed && view.wheel.isHidden)

        // Dynamic Type: every text scales, and accessibility sizes stack the header.
        let texts = [view.titleButton.titleLabel!] + view.weekdayLabels + view.dayButtons.map { $0.titleLabel! }
        for label in texts {
            precondition(label.adjustsFontForContentSizeCategory, "\(tag) text must follow Dynamic Type")
            precondition(label.font.fontDescriptor.object(forKey: .textStyle) != nil, "\(tag) text needs a text style")
        }
        view.applyContentSize(.accessibilityExtraExtraExtraLarge)
        precondition(view.header.axis == .vertical, "\(tag) large text moves month buttons below the title")
        view.applyContentSize(.large)
        precondition(view.header.axis == .horizontal)

        // A 320pt screen minus the sheet's 6pt insets still gives each day a 44pt target.
        let host = UIView(frame: CGRect(x: 0, y: 0, width: 308, height: 800))
        view.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(view)
        NSLayoutConstraint.activate([
            view.leadingAnchor.constraint(equalTo: host.leadingAnchor),
            view.trailingAnchor.constraint(equalTo: host.trailingAnchor),
            view.topAnchor.constraint(equalTo: host.topAnchor),
        ])
        host.layoutIfNeeded()
        for day in view.dayButtons {
            precondition(day.frame.width >= 44 - 0.5 && day.frame.height >= 44 - 0.5, "\(tag) day target \(day.frame)")
        }
        precondition(view.previousButton.frame.width >= 44 && view.nextButton.frame.height >= 44)
    }

    /// The full range starts at 0000-01-01 (1 BC); its title, wheel row and spoken
    /// days must differ from 0001 (AD 1) in the app language.
    @MainActor
    static func checkEra(tag: String, copy: DateSelectionCalendarCopy, titles: [String], years: [String], spoken: String) {
        let view = DateSelectionCalendarView(
            selected: nil, initial: day("0000-01-01"), bounds: CivilDay.earliest ... CivilDay.latest, today: nil,
            locale: Locale(identifier: tag), copy: copy,
        )
        precondition(view.titleButton.title(for: .normal) == titles[0] && view.titleButton.accessibilityLabel == titles[0],
                     "\(tag) year 0 title \(String(describing: view.titleButton.title(for: .normal)))")
        precondition(button(view, "0000-01-01").accessibilityLabel == spoken, "\(tag) year 0 spoken day")
        precondition(!view.previousButton.isEnabled, "\(tag) 0000-01 is the first month")
        let wheelYears = (0 ... 1).map { view.pickerView(view.wheel, titleForRow: $0, forComponent: 1) }
        precondition(wheelYears == years, "\(tag) wheel years \(wheelYears)")
        view.show(CalendarMonth(year: 1, month: 1)!)
        precondition(view.titleButton.title(for: .normal) == titles[1], "\(tag) year 1 title")
        // Bold text keeps its text style and the preferred size, so Dynamic Type scales it once.
        let bold = DateSelectionCalendarView.font(.footnote, bold: true)
        let plain = UIFont.preferredFont(forTextStyle: .footnote)
        precondition(bold.fontDescriptor.symbolicTraits.contains(.traitBold) && bold.pointSize == plain.pointSize,
                     "\(tag) bold font \(bold.pointSize) vs \(plain.pointSize)")
    }

    /// Runs the control's registered target-actions, as UIKit does for a tap. Without a
    /// UIApplication, `sendActions(for:)` delivers nothing on the host. Disabled
    /// controls are still invoked so the grid's own guards are exercised.
    @MainActor
    static func tap(_ control: UIControl) {
        for target in control.allTargets {
            for action in control.actions(forTarget: target, forControlEvent: .touchUpInside) ?? [] {
                _ = (target as NSObject).perform(Selector(action), with: control)
            }
        }
    }

    @MainActor
    static func button(_ view: DateSelectionCalendarView, _ value: String) -> DateSelectionDayButton {
        view.dayButtons.first { $0.cell.day == day(value) }!
    }
}
