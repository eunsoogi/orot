import UIKit

/// Rounds app-filled native controls without changing their layout or touch geometry.
enum NativeFilledButtonShape {
    static func cornerRadius(in bounds: CGRect) -> CGFloat {
        max(0, min(bounds.width, bounds.height)) / 2
    }
}

/// Reuses a real seven-column week. Size changes never transform text or event controls.
@MainActor
final class ScheduleTimelineCell: UICollectionViewCell {
    enum Action {
        case date(String)
        case event(String, String)
        case overflow(String)
    }

    private final class DayColumn: UIView {
        let day = UIButton(type: .system)
        let dayFace = UIView()
        let first = UIButton(type: .system)
        let second = UIButton(type: .system)
        let overflow = UIButton(type: .system)
        var actions: [UIButton] {
            [day, first, second, overflow]
        }

        override init(frame: CGRect) {
            super.init(frame: frame)
            addSubview(dayFace)
            dayFace.isUserInteractionEnabled = false
            actions.forEach(addSubview)
            clipsToBounds = true
            day.titleLabel?.font = .preferredFont(forTextStyle: .callout)
            day.titleLabel?.adjustsFontForContentSizeCategory = true
            overflow.layer.cornerRadius = 4
            for button in [first, second, overflow] {
                button.titleLabel?.font = .preferredFont(forTextStyle: .caption1)
                button.titleLabel?.adjustsFontForContentSizeCategory = true
                button.titleLabel?.lineBreakMode = .byTruncatingTail
            }
        }

        required init?(coder _: NSCoder) {
            nil
        }

        func place(density: CGFloat) {
            let width = max(0, bounds.width - 2)
            let side = min(44, width)
            dayFace.frame = CGRect(x: (bounds.width - side) / 2, y: (44 - side) / 2, width: side, height: side)
            dayFace.layer.cornerRadius = NativeFilledButtonShape.cornerRadius(in: dayFace.bounds)
            var y: CGFloat = 0
            for button in actions where !button.isHidden {
                let h: CGFloat = button === day ? 44 : 18 + density
                button.frame = CGRect(x: 1, y: y, width: width, height: h)
                if button === first || button === second {
                    button.layer.cornerRadius = NativeFilledButtonShape.cornerRadius(in: button.bounds)
                }
                y += h + 2
            }
        }
    }

    private let month = UILabel()
    private let columns = (0 ..< 7).map { _ in DayColumn() }
    private let monthFormat = ScheduleTimelineCalendar.displayDateFormatter(includeDay: false)
    private let dateFormat = ScheduleTimelineCalendar.displayDateFormatter(includeDay: true)
    private var days: [String: ScheduleTimelinePresentation.Day] = [:]
    private var dateKeys: [String] = []
    private var caption: CGFloat = 0
    private var density: CGFloat = 0
    private var rtl = false
    private var focus: String?
    private var todayDate: String?
    private var interaction: ((Action) -> Void)?
    private var actions: [ObjectIdentifier: Action] = [:]

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.addSubview(month)
        month.font = .preferredFont(forTextStyle: .headline)
        month.adjustsFontForContentSizeCategory = true
        month.accessibilityTraits.insert(.header)
        for column in columns {
            contentView.addSubview(column)
            column.actions.forEach { $0.addTarget(self, action: #selector(tap), for: .touchUpInside) }
        }
    }

    required init?(coder _: NSCoder) {
        nil
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        retire()
    }

    func retire() {
        interaction = nil
        actions.removeAll()
        days.removeAll()
        for column in columns {
            for action in column.actions {
                action.setTitle(nil, for: .normal)
                action.accessibilityLabel = nil
                action.isHidden = true
            }
        }
    }

    func bind(week: Int, caption: CGFloat, density: CGFloat, presentation: ScheduleTimelinePresentation?,
              days: [String: ScheduleTimelinePresentation.Day], interaction: @escaping (Action) -> Void)
    {
        self.caption = caption
        self.density = density
        self.days = days
        rtl = presentation?.rtl ?? false
        focus = presentation?.focusedDate
        todayDate = presentation?.todayDate
        self.interaction = interaction
        let dates = (0 ..< 7).map { ScheduleTimelineCalendar.date(week: week, day: $0) }
        dateKeys = dates.map(ScheduleTimelineCalendar.key)
        month.isHidden = caption == 0
        month.text = caption > 0 ? dates.last.map(monthFormat.string(from:)) : nil
        configure()
    }

    func resize(density: CGFloat, caption: CGFloat) {
        let capacityChanged = (self.density >= 3) != (density >= 3)
        self.density = density
        self.caption = caption
        if capacityChanged {
            configure()
        }
        setNeedsLayout()
    }

    private func configure() {
        actions.removeAll(keepingCapacity: true)
        let capacity = density >= 3 ? 2 : 1
        for (index, date) in dateKeys.enumerated() {
            let column = columns[index]
            let items = days[date]
            let today = items?.today ?? (date == todayDate)
            let dayNumber = String(Int(date.suffix(2)) ?? 0)
            let civilDate = ScheduleTimelineCalendar.dayIndex(date).map {
                ScheduleTimelineCalendar.date(week: $0 / 7, day: $0 % 7)
            }
            column.day.setTitle(dayNumber, for: .normal)
            column.day.accessibilityLabel = items?.label ?? civilDate.map(dateFormat.string(from:))
            let focused = date == focus
            column.day.accessibilityTraits = items == nil ? [.staticText] : (focused ? [.button, .selected] : [.button])
            column.day.tintColor = focused ? .white : today ? Self.primaryText : .label
            column.dayFace.backgroundColor = focused ? Self.primaryAction : .clear
            column.dayFace.layer.borderColor = Self.primaryText.resolvedColor(with: traitCollection).cgColor
            column.dayFace.layer.borderWidth = today && !focused ? 1 : 0
            column.day.isHidden = false
            column.day.isUserInteractionEnabled = items != nil
            if items != nil {
                actions[ObjectIdentifier(column.day)] = .date(date)
            }

            var events = items?.events ?? []
            if capacity == 1, events.count == 2, events[1].selected, !events[0].selected {
                events.swapAt(0, 1)
            }
            for (slot, button) in [column.first, column.second].enumerated() {
                guard slot < capacity, slot < events.count else {
                    button.isHidden = true
                    button.setTitle(nil, for: .normal)
                    button.accessibilityLabel = nil
                    continue
                }
                let event = events[slot]
                button.setTitle(event.title, for: .normal)
                button.accessibilityLabel = event.label
                button.accessibilityTraits = event.selected ? [.button, .selected] : [.button]
                button.tintColor = event.selected ? .white : .label
                button.backgroundColor = event.selected ? Self.primaryAction : event.saved ? Self.savedBackground : Self.eventBackground
                button.isHidden = false
                actions[ObjectIdentifier(button)] = .event(date, event.token)
            }

            let overflow = (items?.overflowCount ?? 0) + max(0, events.count - capacity)
            column.overflow.isHidden = overflow == 0
            column.overflow.setTitle(overflow > 0 ? "+\(overflow)" : nil, for: .normal)
            column.overflow.accessibilityLabel = capacity == 1 ? items?.singleOverflowLabel : items?.overflowLabel
            if overflow > 0 {
                actions[ObjectIdentifier(column.overflow)] = .overflow(date)
            }
        }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let w = contentView.bounds.width / 7
        month.frame = CGRect(x: 1, y: 0, width: max(0, contentView.bounds.width - 2), height: caption)
        for (index, column) in columns.enumerated() {
            column.frame = CGRect(x: CGFloat(rtl ? 6 - index : index) * w, y: caption,
                                  width: w, height: max(0, contentView.bounds.height - caption))
            column.place(density: density)
        }
    }

    // Matches the current appColors tokens for the stock Schedule collection.
    private static let primaryAction = color(0x1B64DA)
    private static let primaryText = UIColor { $0.userInterfaceStyle == .dark ? color(0x9FC2FF) : color(0x1B64DA) }
    private static let eventBackground = UIColor { $0.userInterfaceStyle == .dark ? color(0x18365A) : color(0xE8F3FF) }
    private static let savedBackground = UIColor { $0.userInterfaceStyle == .dark ? color(0x173C30) : color(0xE5F5ED) }

    private nonisolated static func color(_ rgb: UInt32) -> UIColor {
        UIColor(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }

    @objc private func tap(_ button: UIButton) {
        guard let action = actions[ObjectIdentifier(button)] else { return }
        interaction?(action)
    }
}
