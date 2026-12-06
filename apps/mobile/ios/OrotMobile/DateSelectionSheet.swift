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

    /// Every string is required so the sheet never mixes bundle and app languages.
    init?(_ source: NSDictionary?) {
        func text(_ key: String) -> String? {
            guard let value = source?[key] as? String, !value.isEmpty else { return nil }
            return value
        }
        guard let title = text("title"), let cancel = text("cancel"), let done = text("done"),
              let preserveOriginal = text("preserveOriginal"), let invalidTitle = text("invalidTitle"),
              let invalidMessage = text("invalidMessage"), let confirm = text("confirm")
        else { return nil }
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
        // An existing value opens its own day; otherwise the caller's first day, else today, inside the bounds.
        let suggested = (request["initial"] as? String).flatMap { $0.isEmpty ? nil : DateSelectionSheetDate.initial($0) }
        guard let initial = DateSelectionSheetDate.initial(value) ?? suggested.map(bounds.clamp)
            ?? DateSelectionSheetDate.today(within: bounds)
        else {
            onResult?(["error": "unavailable"])
            return
        }
        let preservesOriginal = !value.isEmpty && DateSelectionSheetDate.initial(value) == nil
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

/// The system owns calendar drawing, drag dismissal, adaptation and background dimming.
/// Only its display locale is set from the app language; values stay UTC civil days.
final class DateSelectionSheetController: UIViewController, UISheetPresentationControllerDelegate {
    private let picker = UIDatePicker()
    private let initial: Date
    private let bounds: DateSelectionSheetDate.Bounds
    private let hasOriginal: Bool
    private let showsOriginalNotice: Bool
    private let locale: Locale
    private let copy: DateSelectionSheetCopy
    private var changed = false
    private var finish: ((String?) -> Void)?

    init(
        initial: Date, bounds: DateSelectionSheetDate.Bounds, hasOriginal: Bool, showsOriginalNotice: Bool,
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
        picker.datePickerMode = .date
        picker.preferredDatePickerStyle = .inline
        picker.locale = locale
        picker.calendar = DateSelectionSheetLocale.calendar(for: locale)
        picker.timeZone = DateSelectionSheetDate.calendar.timeZone
        picker.minimumDate = bounds.minimum
        picker.maximumDate = bounds.maximum
        picker.date = initial
        picker.accessibilityLanguage = locale.identifier
        picker.addTarget(self, action: #selector(dateChanged), for: .valueChanged)
        picker.accessibilityIdentifier = "date-selection-native-picker"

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
        picker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        scroll.addSubview(picker)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            picker.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 12),
            picker.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -12),
            picker.centerXAnchor.constraint(equalTo: scroll.frameLayoutGuide.centerXAnchor),
            picker.leadingAnchor.constraint(greaterThanOrEqualTo: scroll.contentLayoutGuide.leadingAnchor),
            picker.trailingAnchor.constraint(lessThanOrEqualTo: scroll.contentLayoutGuide.trailingAnchor),
            scroll.contentLayoutGuide.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
        ])
    }

    @objc private func cancelled() {
        dismissAndFinish(nil)
    }

    @objc private func dateChanged() {
        changed = true
    }

    @objc private func done() {
        switch DateSelectionSheetDate.decision(hasOriginal: hasOriginal, changed: changed, selected: picker.date, bounds: bounds) {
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
