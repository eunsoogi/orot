import UIKit

/// App-drawn month grid for the shared date sheet.
///
/// It replaces the inline system date picker so every visible and spoken string
/// (month title, weekdays, days, previous/next month, month/year wheel) comes
/// from the app language: `DateSelectionMonthPage` for dates and the request copy
/// for controls. Only public UIKit API is used. Navigating months or the wheel
/// never selects a day; only tapping an enabled day changes the selection.
final class DateSelectionCalendarView: UIView, UIPickerViewDataSource, UIPickerViewDelegate {
    var onSelect: ((CivilDay) -> Void)?
    private(set) var month: CalendarMonth
    private(set) var selected: CivilDay?
    private(set) var isChoosingMonth = false
    private(set) var page: DateSelectionMonthPage
    let range: ClosedRange<CivilDay>
    let locale: Locale
    let copy: DateSelectionCalendarCopy
    let today: CivilDay?
    private let text: DateSelectionText

    let header = UIStackView()
    var compactHeaderStacks = false
    var onHeaderMetricsChanged: (() -> Void)?
    let titleButton = UIButton(type: .system)
    let previousButton = UIButton(type: .system)
    let nextButton = UIButton(type: .system)
    let weekdayRow = UIStackView()
    let grid = UIStackView()
    let wheel = UIPickerView()
    private(set) var dayButtons: [DateSelectionDayButton] = []
    private(set) var weekdayLabels: [UILabel] = []

    init(selected: CivilDay?, initial: CivilDay, bounds: ClosedRange<CivilDay>, today: CivilDay?,
         locale: Locale, copy: DateSelectionCalendarCopy)
    {
        self.selected = selected
        range = bounds
        self.locale = locale
        self.copy = copy
        self.today = today
        text = DateSelectionText(locale: locale)
        month = Self.clamp(CalendarMonth(initial), to: bounds)
        page = DateSelectionMonthPage(month: month, selected: selected, today: today, bounds: bounds, locale: locale)
        super.init(frame: .zero)
        accessibilityLanguage = locale.identifier
        build()
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: DateSelectionCalendarView, _) in
                view.applyContentSize(view.traitCollection.preferredContentSizeCategory)
                view.onHeaderMetricsChanged?()
            }
        }
        render()
    }

    required init?(coder _: NSCoder) {
        nil
    }

    /// Months outside the bounds have no selectable day, so they are never shown.
    static func clamp(_ month: CalendarMonth, to bounds: ClosedRange<CivilDay>) -> CalendarMonth {
        min(max(month, CalendarMonth(bounds.lowerBound)), CalendarMonth(bounds.upperBound))
    }

    private func build() {
        titleButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        titleButton.titleLabel?.adjustsFontForContentSizeCategory = true
        titleButton.titleLabel?.numberOfLines = 0
        titleButton.contentHorizontalAlignment = .leading
        // The chevron follows the title in both writing directions.
        titleButton.semanticContentAttribute = effectiveUserInterfaceLayoutDirection == .rightToLeft
            ? .forceLeftToRight : .forceRightToLeft
        titleButton.accessibilityHint = copy.chooseMonthYear
        titleButton.accessibilityIdentifier = "date-selection-month-title"
        titleButton.addTarget(self, action: #selector(toggleChooser), for: .touchUpInside)
        for (button, symbol, label, identifier, action) in [
            (previousButton, "chevron.left", copy.previousMonth, "date-selection-previous-month", #selector(showPrevious)),
            (nextButton, "chevron.right", copy.nextMonth, "date-selection-next-month", #selector(showNext)),
        ] {
            let image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(textStyle: .title3, scale: .medium))
            button.setImage(image, for: .normal)
            button.accessibilityLabel = label
            button.accessibilityIdentifier = identifier
            button.addTarget(self, action: action, for: .touchUpInside)
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        }
        let navigation = UIStackView(arrangedSubviews: [previousButton, nextButton])
        navigation.spacing = 8
        header.addArrangedSubview(titleButton)
        header.addArrangedSubview(navigation)
        header.spacing = 8

        weekdayRow.distribution = .fillEqually
        for weekday in page.weekdays {
            let label = UILabel()
            label.text = weekday.text
            label.accessibilityLabel = weekday.accessibilityLabel
            label.textAlignment = .center
            label.textColor = .secondaryLabel
            label.font = Self.font(.footnote, bold: true)
            label.adjustsFontForContentSizeCategory = true
            label.numberOfLines = 0
            weekdayLabels.append(label)
            weekdayRow.addArrangedSubview(label)
        }

        grid.axis = .vertical
        grid.spacing = 4
        wheel.dataSource = self
        wheel.delegate = self
        wheel.accessibilityLabel = copy.chooseMonthYear
        wheel.accessibilityIdentifier = "date-selection-month-year-wheel"
        wheel.isHidden = true
        let content = UIStackView(arrangedSubviews: [header, weekdayRow, grid, wheel])
        content.axis = .vertical
        content.spacing = 12
        content.translatesAutoresizingMaskIntoConstraints = false
        addSubview(content)
        NSLayoutConstraint.activate([
            content.leadingAnchor.constraint(equalTo: leadingAnchor),
            content.trailingAnchor.constraint(equalTo: trailingAnchor),
            content.topAnchor.constraint(equalTo: topAnchor),
            content.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
        applyContentSize(traitCollection.preferredContentSizeCategory)
    }

    /// Text-style font for the current content size; bold keeps the text style so
    /// `adjustsFontForContentSizeCategory` scales it once, never twice.
    static func font(_ style: UIFont.TextStyle, bold: Bool) -> UIFont {
        let base = UIFontDescriptor.preferredFontDescriptor(withTextStyle: style)
        guard bold, let descriptor = base.withSymbolicTraits(.traitBold) else { return UIFont(descriptor: base, size: 0) }
        return UIFont(descriptor: descriptor, size: 0)
    }

    /// Accessibility text sizes put the month buttons below the title instead of overlapping it.
    func applyContentSize(_ category: UIContentSizeCategory) {
        let large = compactHeaderStacks || category.isAccessibilityCategory
        let axis: NSLayoutConstraint.Axis = large ? .vertical : .horizontal
        let alignment: UIStackView.Alignment = large ? .leading : .center
        if header.axis != axis {
            header.axis = axis
        }
        if header.alignment != alignment {
            header.alignment = alignment
        }
    }

    override func layoutSubviews() {
        // UIKit reconciles inherited traits before layout, including first attachment.
        applyContentSize(traitCollection.preferredContentSizeCategory)
        super.layoutSubviews()
    }

    func show(_ next: CalendarMonth) {
        month = Self.clamp(next, to: range)
        render()
    }

    private func render() {
        page = DateSelectionMonthPage(month: month, selected: selected, today: today, bounds: range, locale: locale)
        titleButton.setTitle(page.title, for: .normal)
        let chevron = isChoosingMonth ? "chevron.down" : "chevron.right"
        titleButton.setImage(UIImage(systemName: chevron, withConfiguration: UIImage.SymbolConfiguration(textStyle: .headline)), for: .normal)
        titleButton.accessibilityLabel = page.title
        titleButton.accessibilityValue = isChoosingMonth ? copy.expanded : copy.collapsed
        for (button, enabled) in [(previousButton, page.canShowPrevious), (nextButton, page.canShowNext)] {
            button.isEnabled = enabled
            button.accessibilityTraits = enabled ? .button : [.button, .notEnabled]
        }
        weekdayRow.isHidden = isChoosingMonth
        grid.isHidden = isChoosingMonth
        wheel.isHidden = !isChoosingMonth
        grid.arrangedSubviews.forEach { $0.removeFromSuperview() }
        dayButtons = []
        for start in stride(from: 0, to: page.cells.count, by: 7) {
            let row = UIStackView()
            row.distribution = .fillEqually
            for cell in page.cells[start ..< start + 7] {
                guard let cell else {
                    row.addArrangedSubview(UIView())
                    continue
                }
                let button = DateSelectionDayButton(cell: cell, todayValue: copy.today)
                button.addTarget(self, action: #selector(dayTapped(_:)), for: .touchUpInside)
                dayButtons.append(button)
                row.addArrangedSubview(button)
            }
            grid.addArrangedSubview(row)
        }
        if isChoosingMonth {
            wheel.reloadAllComponents()
            wheel.selectRow(month.month - 1, inComponent: 0, animated: false)
            wheel.selectRow(month.year - range.lowerBound.year, inComponent: 1, animated: false)
        }
        onHeaderMetricsChanged?()
    }

    @objc func showPrevious() {
        guard page.canShowPrevious, let previous = month.adding(months: -1) else { return }
        show(previous)
        UIAccessibility.post(notification: .layoutChanged, argument: titleButton)
    }

    @objc func showNext() {
        guard page.canShowNext, let next = month.adding(months: 1) else { return }
        show(next)
        UIAccessibility.post(notification: .layoutChanged, argument: titleButton)
    }

    @objc func toggleChooser() {
        isChoosingMonth.toggle()
        render()
    }

    @objc private func dayTapped(_ sender: DateSelectionDayButton) {
        guard sender.cell.isEnabled else { return }
        selected = sender.cell.day
        render()
        onSelect?(sender.cell.day)
    }

    // MARK: Month and year wheel

    func numberOfComponents(in _: UIPickerView) -> Int {
        2
    }

    func pickerView(_: UIPickerView, numberOfRowsInComponent component: Int) -> Int {
        component == 0 ? 12 : range.upperBound.year - range.lowerBound.year + 1
    }

    func pickerView(_: UIPickerView, titleForRow row: Int, forComponent component: Int) -> String? {
        component == 0 ? text.monthName(row + 1) : text.yearName(range.lowerBound.year + row)
    }

    func pickerView(_: UIPickerView, accessibilityLabelForComponent component: Int) -> String? {
        component == 0 ? copy.monthColumn : copy.yearColumn
    }

    /// Moves only the visible month; months outside the bounds snap back into range.
    func pickerView(_ picker: UIPickerView, didSelectRow _: Int, inComponent _: Int) {
        let year = range.lowerBound.year + picker.selectedRow(inComponent: 1)
        guard let chosen = CalendarMonth(year: year, month: picker.selectedRow(inComponent: 0) + 1) else { return }
        month = Self.clamp(chosen, to: range)
        render()
    }
}
