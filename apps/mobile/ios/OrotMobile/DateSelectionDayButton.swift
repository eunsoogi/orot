import UIKit

/// Rounds app-filled native controls without changing their layout or touch geometry.
enum NativeFilledButtonShape {
    static func cornerRadius(in bounds: CGRect) -> CGFloat {
        max(0, min(bounds.width, bounds.height)) / 2
    }
}

/// Spoken and visible copy that React Native sends in the app language.
struct DateSelectionCalendarCopy {
    let previousMonth: String
    let nextMonth: String
    let chooseMonthYear: String
    let expanded: String
    let collapsed: String
    let today: String
    let monthColumn: String
    let yearColumn: String
}

/// One day of the grid. Selected, today and unavailable days differ in color
/// and also in accessibility traits and value, never by color alone.
final class DateSelectionDayButton: UIButton {
    let cell: DateSelectionMonthPage.Cell
    private let selection = UIView()

    /// Foreground on the tinted selection circle that keeps contrast in light and dark mode.
    static let selectedForeground = UIColor { traits in
        traits.userInterfaceStyle == .dark ? .black : .white
    }

    init(cell: DateSelectionMonthPage.Cell, todayValue: String) {
        self.cell = cell
        super.init(frame: .zero)
        selection.isUserInteractionEnabled = false
        selection.backgroundColor = tintColor
        selection.isHidden = !cell.isSelected
        insertSubview(selection, at: 0)
        setTitle(cell.text, for: .normal)
        titleLabel?.font = DateSelectionCalendarView.font(.title3, bold: cell.isSelected)
        titleLabel?.adjustsFontForContentSizeCategory = true
        let color: UIColor = cell.isSelected ? Self.selectedForeground
            : !cell.isEnabled ? .tertiaryLabel : cell.isToday ? tintColor : .label
        setTitleColor(color, for: .normal)
        setTitleColor(.tertiaryLabel, for: .disabled)
        isEnabled = cell.isEnabled
        accessibilityLabel = cell.accessibilityLabel
        accessibilityValue = cell.isToday ? todayValue : nil
        var traits: UIAccessibilityTraits = .button
        if cell.isSelected {
            traits.insert(.selected)
        }
        if !cell.isEnabled {
            traits.insert(.notEnabled)
        }
        accessibilityTraits = traits
        accessibilityIdentifier = "date-selection-day-\(cell.day.string)"
        heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    }

    required init?(coder _: NSCoder) {
        nil
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        selection.backgroundColor = tintColor
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let side = max(0, min(bounds.width, bounds.height) - 4)
        selection.frame = CGRect(x: (bounds.width - side) / 2, y: (bounds.height - side) / 2, width: side, height: side)
        selection.layer.cornerRadius = NativeFilledButtonShape.cornerRadius(in: selection.bounds)
        sendSubviewToBack(selection)
    }
}
