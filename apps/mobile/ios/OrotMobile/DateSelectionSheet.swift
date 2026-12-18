import UIKit

/// Fixed sheet copy supplied by React Native in the app language.
struct DateSelectionSheetCopy {
    let title: String
    let cancel: String
    let done: String
    let preserveOriginal: String
    let invalidTitle: String
    let invalidMessage: String
    let confirm: String
    let calendar: DateSelectionCalendarCopy

    /// Every string is required so the sheet never mixes bundle and app languages.
    init?(_ source: NSDictionary?) {
        func text(_ key: String) -> String? {
            guard let value = source?[key] as? String, !value.isEmpty else { return nil }
            return value
        }
        guard let title = text("title"), let cancel = text("cancel"), let done = text("done"),
              let preserveOriginal = text("preserveOriginal"), let invalidTitle = text("invalidTitle"),
              let invalidMessage = text("invalidMessage"), let confirm = text("confirm"),
              let previousMonth = text("previousMonth"), let nextMonth = text("nextMonth"),
              let chooseMonthYear = text("chooseMonthYear"), let expanded = text("expanded"),
              let collapsed = text("collapsed"), let today = text("today"),
              let monthColumn = text("monthColumn"), let yearColumn = text("yearColumn")
        else { return nil }
        calendar = DateSelectionCalendarCopy(
            previousMonth: previousMonth, nextMonth: nextMonth, chooseMonthYear: chooseMonthYear,
            expanded: expanded, collapsed: collapsed, today: today, monthColumn: monthColumn, yearColumn: yearColumn,
        )
        self.title = title
        self.cancel = cancel
        self.done = done
        self.preserveOriginal = preserveOriginal
        self.invalidTitle = invalidTitle
        self.invalidMessage = invalidMessage
        self.confirm = confirm
    }
}

/// UIKit manages compact sheet dismissal and adaptation; the app draws the
/// month grid so every visible and spoken calendar string follows the app language.
final class DateSelectionSheetController: UIViewController, UISheetPresentationControllerDelegate {
    private var calendar: DateSelectionCalendarView?
    private let initial: CivilDay
    private let bounds: ClosedRange<CivilDay>
    private let hasOriginal: Bool
    private let showsOriginalNotice: Bool
    private let locale: Locale
    private let copy: DateSelectionSheetCopy
    private var rail: DateSelectionSheetRail?
    private var actionHost: DateSelectionSheetActionHost?
    private var announcedTitle = false
    private var changed = false
    private var finish: ((String?) -> Void)?

    init(
        initial: CivilDay, bounds: ClosedRange<CivilDay>, hasOriginal: Bool, showsOriginalNotice: Bool,
        locale: Locale, copy: DateSelectionSheetCopy, rail: DateSelectionSheetRail?, fullWindow: Bool,
        finish: @escaping (String?) -> Void,
    ) {
        self.initial = initial
        self.bounds = bounds
        self.hasOriginal = hasOriginal
        self.showsOriginalNotice = showsOriginalNotice
        self.locale = locale
        self.copy = copy
        self.rail = rail
        self.finish = finish
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = fullWindow ? .overFullScreen : .pageSheet
        if let sheet = sheetPresentationController {
            sheet.detents = [.large()]
            sheet.prefersGrabberVisible = true
            sheet.delegate = self
        }
    }

    required init?(coder _: NSCoder) {
        nil
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        view.accessibilityLanguage = locale.identifier
        view.accessibilityViewIsModal = modalPresentationStyle == .overFullScreen
        let calendar = DateSelectionCalendarView(
            selected: initial, initial: initial, bounds: bounds, today: DateSelectionSheetDate.today(),
            locale: locale, copy: copy.calendar,
        )
        calendar.onSelect = { [weak self] _ in self?.changed = true }
        calendar.accessibilityIdentifier = "date-selection-native-picker"
        calendar.translatesAutoresizingMaskIntoConstraints = false
        self.calendar = calendar

        let scroll = UIScrollView()
        scroll.alwaysBounceVertical = true
        scroll.isDirectionalLockEnabled = true
        let content = scroll.contentLayoutGuide
        // Prefer a fitted viewport but retain 44pt day targets. A narrow rail
        // leaves the calendar horizontally scrollable inside its own lane.
        let fitContent = content.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor)
        fitContent.priority = .defaultHigh
        let sidePadding: CGFloat = 6
        let notice = UILabel()
        notice.text = copy.preserveOriginal
        notice.numberOfLines = 0
        notice.font = .preferredFont(forTextStyle: .footnote)
        notice.adjustsFontForContentSizeCategory = true
        notice.isHidden = !showsOriginalNotice
        let host = DateSelectionSheetActionHost(
            copy: copy, body: [notice, scroll], calendar: calendar,
            rail: rail, ownsFullWindow: modalPresentationStyle == .overFullScreen,
            cancel: { [weak self] in self?.cancelled() }, done: { [weak self] in self?.done() },
        )
        actionHost = host
        view.addSubview(host)
        scroll.addSubview(calendar)
        NSLayoutConstraint.activate([
            host.leftAnchor.constraint(equalTo: view.leftAnchor),
            host.rightAnchor.constraint(equalTo: view.rightAnchor),
            host.topAnchor.constraint(equalTo: view.topAnchor),
            host.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            calendar.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 12),
            calendar.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -12),
            calendar.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            calendar.leadingAnchor.constraint(greaterThanOrEqualTo: content.leadingAnchor, constant: sidePadding),
            calendar.widthAnchor.constraint(greaterThanOrEqualToConstant: 7 * 44),
            calendar.widthAnchor.constraint(lessThanOrEqualToConstant: 440),
            {
                let fill = calendar.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -2 * sidePadding)
                fill.priority = .defaultHigh
                return fill
            }(),
            content.widthAnchor.constraint(greaterThanOrEqualTo: scroll.frameLayoutGuide.widthAnchor),
            fitContent,
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !announcedTitle else { return }
        announcedTitle = true
        UIAccessibility.post(notification: .screenChanged, argument: copy.title)
    }

    /// Retire result ownership before UIKit finishes dismissing a replaced sheet.
    func retire() {
        finish = nil
    }

    func updateRail(_ rail: DateSelectionSheetRail?) {
        guard rail != self.rail else { return }
        self.rail = rail
        actionHost?.rail = rail
    }

    override func accessibilityPerformEscape() -> Bool {
        guard finish != nil else { return false }
        cancelled()
        return true
    }

    private func cancelled() {
        dismissAndFinish(nil)
    }

    private func done() {
        guard finish != nil else { return }
        switch DateSelectionSheetDate.decision(
            hasOriginal: hasOriginal, changed: changed, selected: calendar?.selected, bounds: bounds,
        ) {
        case .keep:
            dismissAndFinish(nil)
        case .invalid:
            let alert = UIAlertController(title: copy.invalidTitle, message: copy.invalidMessage, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: copy.confirm, style: .default))
            present(alert, animated: true)
        case let .commit(value):
            dismissAndFinish(value)
        }
    }

    private func dismissAndFinish(_ value: String?) {
        guard let callback = finish else { return }
        finish = nil
        dismiss(animated: true) { callback(value) }
    }

    func presentationControllerDidDismiss(_: UIPresentationController) {
        let callback = finish
        finish = nil
        callback?(nil)
    }
}
