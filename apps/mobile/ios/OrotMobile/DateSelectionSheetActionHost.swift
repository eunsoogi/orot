import UIKit

/// Uses the same native window-owned page capsule as route actions on a side rail
/// and the shared row of top buttons elsewhere. The date sheet controls
/// presentation and validation, not where the buttons are.
final class DateSelectionSheetActionHost: UIView {
    private typealias Placement = DateSelectionSheetActionPlacement

    private static let grabberClearance: CGFloat = 16
    private static let controlSize = NavigationRootGlassBar.exteriorWidth
    private let keyboard = NavigationDockedKeyboard()
    private let actions = NavigationGlassSurfaceView(frame: .zero)
    /// Cancel and Done over the content, for every window without a rail of its own.
    private let topActions: FloatingTopActionRow
    private let descriptors: [[String: Any]]
    private let ownsFullWindow: Bool
    private var placement: Placement?
    private var railOwner = UUID().uuidString
    private var chrome: DateSelectionSheetChromeLayout!
    var rail: DateSelectionSheetRail? {
        didSet { setNeedsLayout() }
    }

    init(
        copy: DateSelectionSheetCopy,
        scroll: UIScrollView,
        notice: UIView?,
        calendar: DateSelectionCalendarView,
        rail: DateSelectionSheetRail?,
        ownsFullWindow: Bool,
        cancel: @escaping () -> Void,
        done: @escaping () -> Void,
    ) {
        self.rail = rail
        self.ownsFullWindow = ownsFullWindow
        // Both physical and compact presentations dispatch the same actions.
        descriptors = [
            Self.action(id: "cancel", label: copy.cancel, symbol: "xmark", primary: false),
            Self.action(id: "done", label: copy.done, symbol: "checkmark", primary: true),
        ]
        topActions = FloatingTopActionRow(actions: descriptors.map { action in
            .init(id: action["id"] as? String ?? "", label: action["label"] as? String ?? "",
                  symbol: action["systemImageName"] as? String ?? "", testID: action["testID"] as? String ?? "",
                  primary: action["primary"] as? Bool ?? false)
        }) { id in Self.perform(id, cancel: cancel, done: done) }
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        accessibilityIdentifier = "date-selection-native-sheet"
        // No top or rail target is exposed before its same-window layout fits.
        actions.isHidden = true
        topActions.isHidden = true
        if ownsFullWindow {
            NotificationCenter.default.addObserver(
                self, selector: #selector(navigationGeometryChanged(_:)),
                name: Notification.Name("OrotNavigationSurfaceGeometryDidChange"), object: nil,
            )
        }

        actions.isPageDock = true
        actions.translatesAutoresizingMaskIntoConstraints = false
        actions.onAction = { event in
            Self.perform((event as NSDictionary?)?["id"] as? String, cancel: cancel, done: done)
        }
        actions.actions = descriptors as NSArray
        scroll.addSubview(calendar)
        chrome = DateSelectionSheetChromeLayout(
            host: self, scroll: scroll, notice: notice, calendar: calendar, grabber: Self.grabberClearance,
        )
        topActions.translatesAutoresizingMaskIntoConstraints = false
        for view in [actions, topActions] {
            addSubview(view)
            NSLayoutConstraint.activate([
                view.leftAnchor.constraint(equalTo: leftAnchor), view.rightAnchor.constraint(equalTo: rightAnchor),
                view.topAnchor.constraint(equalTo: topAnchor), view.bottomAnchor.constraint(equalTo: bottomAnchor),
            ])
        }
        calendar.onHeaderMetricsChanged = { [weak self] in self?.setNeedsLayout() }
    }

    required init?(coder _: NSCoder) {
        nil
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    @objc private func navigationGeometryChanged(_ notification: Notification) {
        guard let window, (notification.object as? UIView)?.window === window else { return }
        setNeedsLayout()
    }

    private static func perform(_ id: String?, cancel: () -> Void, done: () -> Void) {
        switch id {
        case "page:date-selection-cancel": cancel()
        case "page:date-selection-done": done()
        default: break
        }
    }

    private static func action(id: String, label: String, symbol: String, primary: Bool) -> [String: Any] {
        [
            "id": "page:date-selection-\(id)", "label": label,
            "accessibilityLabel": label, "testID": "date-selection-\(id)",
            "systemImageName": symbol, "primary": primary, "railAnchor": "top",
        ]
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        keyboard.changed = { [weak self] in self?.setNeedsLayout() }
        keyboard.attach(to: window)
        // Every actual window attachment obtains a new action owner, even if
        // the next measured geometry is numerically identical.
        placement = nil
        railOwner = UUID().uuidString
        actions.railActionOwner = railOwner
        actions.scrollRailPlan = nil
        actions.isHidden = true
        topActions.isHidden = true
        setNeedsLayout()
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let window else { return }
        let next = measuredPlacement(in: window)
        // A rail-admitted modal can outlive one layout measurement. Missing or
        // stale geometry is not proof of a compact device or a vacant sidebar.
        if next == nil, ownsFullWindow,
           NavigationSurfaceGeometry.mountedFrame(in: window)?.side != "bottom"
        {
            placement = nil
            actions.scrollRailPlan = nil
            actions.isHidden = true
            topActions.isHidden = true
            return
        }
        if let next {
            exchange(topActions, for: actions)
            guard next != placement else { return }
            placement = next
            updateActions(for: next, in: window)
            chrome.showRail(next)
            actions.railRightInset = next.inset
            actions.railTopInset = next.top
            actions.railBottomInset = next.bottom
            actions.railAvailableHeight = next.availableHeight
            actions.layoutMode = next.side.rawValue
        } else {
            placement = nil
            actions.scrollRailPlan = nil
            if actions.layoutMode != "bottom" {
                actions.layoutMode = "bottom"
            }
            exchange(actions, for: topActions)
            chrome.showTop(
                safe: safeAreaLayoutGuide.layoutFrame, line: FloatingTopActionGeometry.line(in: self),
                actions: topActions.buttons.count,
            )
            // The line follows the text size, which does not change the bounds of the row.
            topActions.setNeedsLayout()
        }
    }

    /// Shows one of the two places of Cancel and Done. VoiceOver stays on the same action.
    private func exchange(_ old: UIView, for new: UIView) {
        guard new.isHidden || !old.isHidden else { return }
        let focused = UIAccessibility.focusedElement(using: nil) as? UIButton
        let id = focused?.isDescendant(of: self) == true && !old.isHidden ? focused?.accessibilityIdentifier : nil
        old.isHidden = true
        new.isHidden = false
        guard let id else { return }
        let buttons = new === topActions ? topActions.buttons : Array(actions.contextualButtons.values)
        if let same = buttons.first(where: { $0.accessibilityIdentifier == id }), same !== focused {
            UIAccessibility.post(notification: .layoutChanged, argument: same)
        }
    }

    /// Keep both original targets in their current measured physical lane.
    private func updateActions(for placement: Placement, in window: UIWindow) {
        let appearance: [String: Any] = ["clearChrome": true]
        let controls = descriptors.map { $0.merging(appearance) { _, value in value } }
        actions.actions = placement.capacity == .unavailable ? [] : controls as NSArray
        if placement.capacity == .paged {
            let x = placement.side == .left
                ? window.bounds.minX + placement.inset
                : window.bounds.maxX - placement.inset - Self.controlSize
            let clip = CGRect(x: x, y: window.bounds.minY + placement.top, width: Self.controlSize,
                              height: placement.availableHeight - placement.top - placement.bottom)
            actions.scrollRailPlan = NavigationShortRailScrollView.plan(
                side: placement.side.rawValue, clip: clip,
                actions: controls.compactMap(NavigationActionDescriptor.init), owner: railOwner,
            )
        } else {
            actions.scrollRailPlan = nil
        }
    }

    static func canPresentOnPhysicalRail(_ rail: DateSelectionSheetRail?, in window: UIWindow) -> Bool {
        guard let rail, matchesMountedRail(rail, in: window) else { return false }
        return Placement(
            rail: rail, windowFrame: window.bounds, hostFrame: window.bounds,
            hostBounds: window.bounds, safe: window.safeAreaLayoutGuide.layoutFrame, controlSize: controlSize,
            contiguousHeight: NavigationRailActionPlacement.contiguousHeight(controlCount: 2, controlHeight: controlSize),
        ) != nil
    }

    private func measuredPlacement(in window: UIWindow) -> Placement? {
        guard ownsFullWindow, let rail,
              placement != nil || Self.matchesMountedRail(rail, in: window)
        else { return nil }
        return Placement(
            rail: rail, windowFrame: window.bounds, hostFrame: convert(bounds, to: window),
            hostBounds: bounds, safe: safeAreaLayoutGuide.layoutFrame, controlSize: Self.controlSize,
            contiguousHeight: NavigationRailActionPlacement.contiguousHeight(controlCount: descriptors.count, controlHeight: Self.controlSize),
            dockedKeyboard: keyboard.frame(in: window),
        )
    }

    /// Geometry chooses placement without giving a detached source dispatch authority.
    private static func matchesMountedRail(_ rail: DateSelectionSheetRail, in window: UIWindow) -> Bool {
        guard let mounted = NavigationSurfaceGeometry.mountedFrame(in: window),
              mounted.side == rail.side.rawValue else { return false }
        let edge = rail.side == .left
            ? mounted.frame.minX - window.bounds.minX
            : window.bounds.maxX - mounted.frame.maxX
        return abs(rail.railRightInset - edge) <= 1
    }
}
