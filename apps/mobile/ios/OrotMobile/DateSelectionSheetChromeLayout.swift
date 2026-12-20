import UIKit

/// The compact date actions float alongside the existing month header. The
/// header leaves the scroll view only in compact geometry; the same native
/// controls, targets and selection state return to the calendar on a rail.
@MainActor
final class DateSelectionSheetChromeLayout {
    private enum Mode: Equatable { case pending, rail, header, narrow }
    private let calendar: DateSelectionCalendarView
    private weak var originalHeaderStack: UIStackView?
    private let compactHeader: UIView
    private let headerLane: UIView
    private let actionsWidth: CGFloat
    private let gap: CGFloat
    private let bodyLeft: NSLayoutConstraint
    private let bodyRight: NSLayoutConstraint
    private let bodyTop: NSLayoutConstraint
    private let rail: [NSLayoutConstraint]
    private let header: [NSLayoutConstraint]
    private let donatedHeading: [NSLayoutConstraint]
    private let narrow: [NSLayoutConstraint]
    private var mode = Mode.pending

    init(
        host: UIView, body: [UIView], calendar: DateSelectionCalendarView,
        actions: NavigationGlassSurfaceView, controlSize: CGFloat, grabber: CGFloat,
    ) {
        let compactHeader = UIView()
        let headerLane = UIView()
        let gap = actions.innerActions.spacing
        // Direct native page targets, spacer, and the existing dock edge insets.
        let actionsWidth = 2 * controlSize + 2 * gap + 4
        let stack = UIStackView(arrangedSubviews: body)
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        compactHeader.accessibilityIdentifier = "date-selection-compact-header"
        compactHeader.isHidden = true
        stack.insertArrangedSubview(compactHeader, at: max(0, body.count - 1))
        host.addSubview(stack)
        host.addSubview(actions)

        let safe = host.safeAreaLayoutGuide
        let bodyLeft = stack.leftAnchor.constraint(equalTo: safe.leftAnchor)
        let bodyRight = stack.rightAnchor.constraint(equalTo: safe.rightAnchor)
        let bodyTop = stack.topAnchor.constraint(equalTo: safe.topAnchor, constant: grabber)
        let rail = [
            actions.leftAnchor.constraint(equalTo: host.leftAnchor),
            actions.rightAnchor.constraint(equalTo: host.rightAnchor),
            actions.topAnchor.constraint(equalTo: host.topAnchor),
            actions.bottomAnchor.constraint(equalTo: host.bottomAnchor),
        ]

        compactHeader.addSubview(headerLane)
        headerLane.translatesAutoresizingMaskIntoConstraints = false
        let calendarFill = headerLane.widthAnchor.constraint(equalTo: compactHeader.widthAnchor, constant: -12)
        calendarFill.priority = .defaultHigh
        NSLayoutConstraint.activate([
            headerLane.centerXAnchor.constraint(equalTo: compactHeader.centerXAnchor),
            headerLane.leadingAnchor.constraint(greaterThanOrEqualTo: compactHeader.leadingAnchor, constant: 6),
            headerLane.widthAnchor.constraint(lessThanOrEqualToConstant: 440),
            calendarFill,
            headerLane.topAnchor.constraint(equalTo: compactHeader.topAnchor),
            headerLane.bottomAnchor.constraint(equalTo: compactHeader.bottomAnchor),
        ])
        let directSize = [
            actions.widthAnchor.constraint(equalToConstant: actionsWidth),
            actions.heightAnchor.constraint(equalToConstant: controlSize),
        ]
        let header = directSize + [
            actions.trailingAnchor.constraint(equalTo: headerLane.trailingAnchor),
            actions.centerYAnchor.constraint(equalTo: headerLane.centerYAnchor),
            headerLane.heightAnchor.constraint(greaterThanOrEqualToConstant: controlSize),
        ]
        let monthHeader = calendar.header
        let donatedHeading = [
            monthHeader.leadingAnchor.constraint(equalTo: headerLane.leadingAnchor),
            monthHeader.trailingAnchor.constraint(equalTo: actions.leadingAnchor, constant: -gap),
            monthHeader.topAnchor.constraint(equalTo: headerLane.topAnchor),
            monthHeader.bottomAnchor.constraint(equalTo: headerLane.bottomAnchor),
        ]
        // Preserve the previously accessible layout only when a real measured
        // width cannot contain both control groups without overlap.
        let narrow = directSize + [
            actions.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -gap),
            actions.topAnchor.constraint(equalTo: safe.topAnchor, constant: grabber),
            stack.topAnchor.constraint(equalTo: actions.bottomAnchor, constant: gap),
        ]
        self.calendar = calendar
        originalHeaderStack = calendar.header.superview as? UIStackView
        self.compactHeader = compactHeader
        self.headerLane = headerLane
        self.actionsWidth = actionsWidth
        self.gap = gap
        self.bodyLeft = bodyLeft
        self.bodyRight = bodyRight
        self.bodyTop = bodyTop
        self.rail = rail
        self.header = header
        self.donatedHeading = donatedHeading
        self.narrow = narrow
        NSLayoutConstraint.activate([
            bodyLeft, bodyRight, bodyTop, stack.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ])
    }

    func showRail(_ placement: DateSelectionSheetActionPlacement) {
        bodyLeft.constant = placement.side == .left ? placement.reserved : 0
        bodyRight.constant = placement.side == .right ? -placement.reserved : 0
        display(.rail)
    }

    func showCompact(in safe: CGRect) -> Bool {
        guard !safe.isEmpty, safe.width.isFinite, safe.width >= actionsWidth + 2 * gap else { return false }
        let month = calendar.header.arrangedSubviews.last?.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize)
        let fit = DateSelectionCompactActionFit.resolve(
            laneWidth: min(440, safe.width - 12), actionsWidth: actionsWidth,
            monthWidth: ceil(month?.width ?? 0), titleWidth: max(0, calendar.titleButton.intrinsicContentSize.width),
            gap: gap, prefersStacked: calendar.traitCollection.preferredContentSizeCategory.isAccessibilityCategory,
        )
        guard fit != .unmeasured, originalHeaderStack != nil else { return false }
        bodyLeft.constant = 0
        bodyRight.constant = 0
        calendar.compactHeaderStacks = fit == .stacked
        calendar.applyContentSize(calendar.traitCollection.preferredContentSizeCategory)
        display(fit == .tooNarrow ? .narrow : .header)
        return true
    }

    private func display(_ next: Mode) {
        guard mode != next else { return }
        let monthHeader = calendar.header
        let focused = UIAccessibility.focusedElement(using: nil) as? UIView
        let retainedFocus = focused?.isDescendant(of: monthHeader) == true ? focused : nil
        NSLayoutConstraint.deactivate(rail + header + donatedHeading + narrow + [bodyTop])
        if mode == .header {
            monthHeader.removeFromSuperview()
            originalHeaderStack?.insertArrangedSubview(monthHeader, at: 0)
        }
        compactHeader.isHidden = next != .header
        if next == .header {
            originalHeaderStack?.removeArrangedSubview(monthHeader)
            monthHeader.removeFromSuperview()
            monthHeader.translatesAutoresizingMaskIntoConstraints = false
            headerLane.addSubview(monthHeader)
            NSLayoutConstraint.activate([bodyTop] + header + donatedHeading)
        } else if next == .narrow {
            NSLayoutConstraint.activate(narrow)
        } else {
            calendar.compactHeaderStacks = false
            calendar.applyContentSize(calendar.traitCollection.preferredContentSizeCategory)
            NSLayoutConstraint.activate([bodyTop] + rail)
        }
        mode = next
        if let retainedFocus, retainedFocus.window != nil {
            UIAccessibility.post(notification: .layoutChanged, argument: retainedFocus)
        }
    }
}
