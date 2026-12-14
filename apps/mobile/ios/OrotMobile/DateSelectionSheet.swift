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
            guard let identifier = request["id"] as? Int else { return }
            let rail = DateSelectionSheetRail(request["rail"] as? NSDictionary)
            if let sheet, sheet.requestID == identifier {
                sheet.controller.updateRail(rail)
                return
            }
            guard identifier > lastRequest else { return }
            lastRequest = identifier
            presentSheet(request, identifier: identifier, rail: rail)
        }
    }

    private var lastRequest = 0
    /// A refused newer request must not update the currently presenting sheet.
    private var sheet: (requestID: Int, controller: DateSelectionSheetController)?

    private func presentSheet(_ request: NSDictionary, identifier: Int, rail: DateSelectionSheetRail?) {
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
            locale: DateSelectionSheetLocale.locale(request["locale"] as? String), copy: copy, rail: rail,
            fullWindow: DateSelectionSheetActionHost.canPresentOnPhysicalRail(rail, in: anchor.window),
        ) { [weak self] date in
            guard let self, sheet?.requestID == identifier else { return }
            sheet = nil
            onResult?(date.map { ["date": $0] } ?? [:])
        }
        sheet = (identifier, controller)
        anchor.present(controller) { [weak self, weak controller] presented in
            guard !presented, let self, sheet?.requestID == identifier else { return }
            controller?.dismiss(animated: false)
            sheet = nil
            onResult?(["error": "unavailable"])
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
        // Choose once on the authenticated presenting window. Later geometry
        // updates may relocate Done within this controller, never replace it.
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
        // VoiceOver reads the sheet and the calendar in the app language.
        view.accessibilityLanguage = locale.identifier
        view.accessibilityViewIsModal = modalPresentationStyle == .overFullScreen
        // A new value starts selected so Done commits it; an existing value stays until a day is tapped.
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
        let notice = UILabel()
        notice.text = copy.preserveOriginal
        notice.numberOfLines = 0
        notice.font = .preferredFont(forTextStyle: .footnote)
        notice.adjustsFontForContentSizeCategory = true
        notice.isHidden = !showsOriginalNotice
        let host = DateSelectionSheetActionHost(
            copy: copy, body: [notice, scroll], rail: rail,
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

    func updateRail(_ rail: DateSelectionSheetRail?) {
        guard rail != self.rail else { return }
        self.rail = rail
        actionHost?.rail = rail
    }

    private func cancelled() {
        dismissAndFinish(nil)
    }

    private func done() {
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
