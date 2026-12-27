import UIKit

/// Places the scrolled content of the date sheet. On a rail it leaves the lane free.
/// Without a rail Cancel and Done float over it: the content fills the sheet under
/// them, and its first line, the month, starts beside or below them.
@MainActor
final class DateSelectionSheetChromeLayout {
    private let scroll: UIScrollView
    private let calendar: DateSelectionCalendarView
    private let notice: UIView?
    private let contentTop: NSLayoutConstraint
    private let bodyLeft: NSLayoutConstraint
    private let bodyRight: NSLayoutConstraint
    private let railTop: NSLayoutConstraint
    private let sheetTop: NSLayoutConstraint

    init(
        host: UIView, scroll: UIScrollView, notice: UIView?, calendar: DateSelectionCalendarView, grabber: CGFloat,
    ) {
        // Every inset below is explicit; UIKit must not add the safe area again.
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.translatesAutoresizingMaskIntoConstraints = false
        host.addSubview(scroll)
        let safe = host.safeAreaLayoutGuide
        let content = scroll.contentLayoutGuide
        bodyLeft = scroll.leftAnchor.constraint(equalTo: safe.leftAnchor)
        bodyRight = scroll.rightAnchor.constraint(equalTo: safe.rightAnchor)
        railTop = scroll.topAnchor.constraint(equalTo: safe.topAnchor, constant: grabber)
        sheetTop = scroll.topAnchor.constraint(equalTo: host.topAnchor)
        if let notice {
            notice.translatesAutoresizingMaskIntoConstraints = false
            scroll.addSubview(notice)
            contentTop = notice.topAnchor.constraint(equalTo: content.topAnchor)
            NSLayoutConstraint.activate([
                notice.leftAnchor.constraint(equalTo: content.leftAnchor),
                notice.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
                calendar.topAnchor.constraint(equalTo: notice.bottomAnchor, constant: 12),
            ])
        } else {
            contentTop = calendar.topAnchor.constraint(equalTo: content.topAnchor)
        }
        self.scroll = scroll
        self.calendar = calendar
        self.notice = notice
        NSLayoutConstraint.activate([
            contentTop, bodyLeft, bodyRight, railTop, scroll.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ])
    }

    func showRail(_ placement: DateSelectionSheetActionPlacement) {
        bodyLeft.constant = placement.side == .left ? placement.reserved : 0
        bodyRight.constant = placement.side == .right ? -placement.reserved : 0
        contentTop.constant = notice == nil ? 12 : 0
        calendar.headerRoom = 0
        sheetTop.isActive = false
        railTop.isActive = true
    }

    /// `line` is the centre of the buttons below the safe top; `actions` counts them.
    func showTop(safe: CGRect, line: CGFloat, actions: Int) {
        guard safe.width > 0, safe.width.isFinite else { return }
        bodyLeft.constant = 0
        bodyRight.constant = 0
        railTop.isActive = false
        sheetTop.isActive = true
        let below = safe.minY + FloatingTopActionGeometry.clearance(line: line)
        guard notice == nil else {
            calendar.headerRoom = 0
            contentTop.constant = below
            return
        }
        let calendarWidth = min(DateSelectionCalendarView.maximumWidth, safe.width - 2 * DateSelectionCalendarView.sidePadding)
        let title = DateSelectionHeaderPlacement(
            surfaceWidth: safe.width, calendarWidth: calendarWidth,
            besideTitle: calendar.headerStacks ? 0 : calendar.monthButtonsWidth + calendar.header.spacing, actions: actions,
        )
        calendar.headerRoom = title.room
        contentTop.constant = title.sharesLine
            // A one-line month has the centre of the buttons; a longer one grows down from there.
            ? max(0, safe.minY + line - calendar.firstLineHeight / 2)
            : below
    }
}

/// Measures of the month row that decide whether it fits beside the buttons.
private extension DateSelectionCalendarView {
    /// Accessibility text sizes put the arrows on a row below the title.
    var headerStacks: Bool {
        traitCollection.preferredContentSizeCategory.isAccessibilityCategory
    }

    var monthButtonsWidth: CGFloat {
        header.arrangedSubviews.last?.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize).width ?? 0
    }

    /// Height of the month row when its title takes one line, whose centre is the row's.
    var firstLineHeight: CGFloat {
        let title = titleButton.intrinsicContentSize.height
        return headerStacks ? title : max(44, title)
    }
}
