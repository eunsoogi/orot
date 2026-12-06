import React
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

/// Presents the shared date-only sheet from the window containing the React control.
/// Every date input in the app uses this one anchor; callers differ only in their request.
final class DateSelectionSheetAnchor: UIView {
    @objc var onResult: RCTDirectEventBlock?
    @objc var request: NSDictionary = [:] {
        didSet {
            guard let identifier = request["id"] as? Int, identifier > lastRequest else { return }
            lastRequest = identifier
            presentSheet(request)
        }
    }

    private var lastRequest = 0
    private var sheet: DateSelectionSheetController?

    private func presentSheet(_ request: NSDictionary) {
        let value = request["date"] as? String ?? ""
        guard sheet == nil, let anchor = WindowPresentationAnchor.resolve(from: self),
              let copy = DateSelectionSheetCopy(request["copy"] as? NSDictionary),
              let bounds = DateSelectionSheetDate.bounds(
                  minimum: request["minimum"] as? String, maximum: request["maximum"] as? String,
              )
        else {
            onResult?(["error": "unavailable"])
            return
        }
        let original = CivilDay(string: value)
        let initial = DateSelectionSheetDate.initial(
            value: value, suggested: request["initial"] as? String, today: DateSelectionSheetDate.today(), bounds: bounds,
        )
        let preservesOriginal = !value.isEmpty && original == nil
        // Dismiss the keyboard before UIKit lays out the modal; no underlying input remains active.
        anchor.window.endEditing(true)
        let controller = DateSelectionSheetController(
            initial: initial, bounds: bounds, hasOriginal: !value.isEmpty, showsOriginalNotice: preservesOriginal,
            locale: DateSelectionSheetLocale.locale(request["locale"] as? String), copy: copy,
        ) { [weak self] date in
            self?.sheet = nil
            self?.onResult?(date.map { ["date": $0] } ?? [:])
        }
        sheet = controller
        anchor.present(controller) { [weak self, weak controller] presented in
            guard !presented else { return }
            controller?.dismiss(animated: false)
            self?.sheet = nil
            self?.onResult?(["error": "unavailable"])
        }
    }
}

@objc(DateSelectionSheetAnchorManager)
final class DateSelectionSheetAnchorManager: RCTViewManager {
    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override func view() -> UIView! {
        DateSelectionSheetAnchor()
    }
}

/// The system owns drag dismissal, adaptation and background dimming; the app draws the
/// month grid so every visible and spoken calendar string follows the app language.
final class DateSelectionSheetController: UIViewController, UISheetPresentationControllerDelegate {
    private var calendar: DateSelectionCalendarView?
    private let initial: CivilDay
    private let bounds: ClosedRange<CivilDay>
    private let hasOriginal: Bool
    private let showsOriginalNotice: Bool
    private let locale: Locale
    private let copy: DateSelectionSheetCopy
    private var changed = false
    private var finish: ((String?) -> Void)?

    init(
        initial: CivilDay, bounds: ClosedRange<CivilDay>, hasOriginal: Bool, showsOriginalNotice: Bool,
        locale: Locale, copy: DateSelectionSheetCopy, finish: @escaping (String?) -> Void,
    ) {
        self.initial = initial
        self.bounds = bounds
        self.hasOriginal = hasOriginal
        self.showsOriginalNotice = showsOriginalNotice
        self.locale = locale
        self.copy = copy
        self.finish = finish
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .pageSheet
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
        // VoiceOver reads the sheet and the calendar in the app language.
        view.accessibilityLanguage = locale.identifier
        // A new value starts selected so Done commits it; an existing value stays until a day is tapped.
        let calendar = DateSelectionCalendarView(
            selected: initial, initial: initial, bounds: bounds, today: DateSelectionSheetDate.today(),
            locale: locale, copy: copy.calendar,
        )
        calendar.onSelect = { [weak self] _ in self?.changed = true }
        calendar.accessibilityIdentifier = "date-selection-native-picker"
        calendar.translatesAutoresizingMaskIntoConstraints = false
        self.calendar = calendar

        let cancel = UIBarButtonItem(title: copy.cancel, style: .plain, target: self, action: #selector(cancelled))
        cancel.accessibilityIdentifier = "date-selection-cancel"
        let done = UIBarButtonItem(title: copy.done, style: .done, target: self, action: #selector(done))
        done.accessibilityIdentifier = "date-selection-done"
        let navigation = UINavigationBar()
        let item = UINavigationItem(title: copy.title)
        item.leftBarButtonItem = cancel
        item.rightBarButtonItem = done
        navigation.items = [item]
        let scroll = UIScrollView()
        scroll.alwaysBounceVertical = true
        let notice = UILabel()
        notice.text = copy.preserveOriginal
        notice.numberOfLines = 0
        notice.font = .preferredFont(forTextStyle: .footnote)
        notice.adjustsFontForContentSizeCategory = true
        notice.isHidden = !showsOriginalNotice
        let stack = UIStackView(arrangedSubviews: [navigation, notice, scroll])
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        scroll.addSubview(calendar)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            calendar.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 12),
            calendar.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -12),
            calendar.centerXAnchor.constraint(equalTo: scroll.frameLayoutGuide.centerXAnchor),
            // A 6pt inset leaves 308pt for seven 44pt days on a 320pt screen.
            calendar.leadingAnchor.constraint(greaterThanOrEqualTo: scroll.frameLayoutGuide.leadingAnchor, constant: 6),
            calendar.widthAnchor.constraint(lessThanOrEqualToConstant: 440),
            {
                let fill = calendar.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -12)
                fill.priority = .defaultHigh
                return fill
            }(),
            scroll.contentLayoutGuide.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
        ])
    }

    @objc private func cancelled() {
        dismissAndFinish(nil)
    }

    @objc private func done() {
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
        dismiss(animated: true) { [weak self] in self?.complete(value) }
    }

    func presentationControllerDidDismiss(_: UIPresentationController) {
        complete(nil)
    }

    private func complete(_ value: String?) {
        let callback = finish
        finish = nil
        callback?(value)
    }
}
