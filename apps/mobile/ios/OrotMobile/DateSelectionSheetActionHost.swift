import UIKit

/// Uses the same native window-owned page capsule as route actions. The
/// date sheet controls presentation and validation, not rail centering.
final class DateSelectionSheetActionHost: UIView {
    private typealias Placement = DateSelectionSheetActionPlacement
    private static let overflowID = "page:overflow"

    private static let grabberClearance: CGFloat = 16
    private static let controlSize = NavigationRootGlassBar.exteriorWidth
    private let keyboard = NavigationDockedKeyboard()
    private let actions = NavigationGlassSurfaceView(frame: .zero)
    private let descriptors: [[String: Any]]
    private let menuDescriptor: [String: Any]
    private let ownsFullWindow: Bool
    private var placement: Placement?
    private var menuOwnership = DateSelectionSheetMenuOwnership()
    private var bodyLeft: NSLayoutConstraint?
    private var bodyRight: NSLayoutConstraint?
    private var railBodyTop: NSLayoutConstraint?
    private var compactConstraints: [NSLayoutConstraint] = []
    private var surfaceRailConstraints: [NSLayoutConstraint] = []
    var rail: DateSelectionSheetRail? {
        didSet { setNeedsLayout() }
    }

    init(
        copy: DateSelectionSheetCopy,
        body: [UIView],
        rail: DateSelectionSheetRail?,
        ownsFullWindow: Bool,
        cancel: @escaping () -> Void,
        done: @escaping () -> Void,
    ) {
        self.rail = rail
        self.ownsFullWindow = ownsFullWindow
        // Use the same app-language actions in either composition; the menu does
        // not bypass the controller’s Cancel, Done, or date-validation callbacks.
        let menuLabel = "\(copy.cancel), \(copy.done)"
        menuDescriptor = [
            "id": Self.overflowID, "label": menuLabel, "accessibilityLabel": menuLabel,
            "testID": "date-selection-overflow", "systemImageName": "ellipsis", "railAnchor": "top", "clearChrome": true,
        ]
        descriptors = [
            Self.action(id: "cancel", label: copy.cancel, symbol: "xmark", primary: false),
            Self.action(id: "done", label: copy.done, symbol: "checkmark", primary: true),
        ]
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        // This initial placement is not exposed before the presenter's native
        // full-window conversion has established the rail frame.
        actions.isHidden = ownsFullWindow
        if ownsFullWindow {
            NotificationCenter.default.addObserver(
                self, selector: #selector(navigationGeometryChanged(_:)),
                name: Notification.Name("OrotNavigationSurfaceGeometryDidChange"), object: nil,
            )
        }

        let stack = UIStackView(arrangedSubviews: body)
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)

        actions.isPageDock = true
        actions.translatesAutoresizingMaskIntoConstraints = false
        actions.onAction = { event in
            switch (event as NSDictionary?)?["id"] as? String {
            case "page:date-selection-cancel": cancel()
            case "page:date-selection-done": done()
            default: break
            }
        }
        actions.actions = descriptors as NSArray
        addSubview(actions)

        let safe = safeAreaLayoutGuide
        let left = stack.leftAnchor.constraint(equalTo: safe.leftAnchor)
        let right = stack.rightAnchor.constraint(equalTo: safe.rightAnchor)
        bodyLeft = left
        bodyRight = right
        railBodyTop = stack.topAnchor.constraint(equalTo: safe.topAnchor, constant: Self.grabberClearance)
        compactConstraints = [
            actions.rightAnchor.constraint(equalTo: safe.rightAnchor, constant: -actions.innerActions.spacing),
            actions.topAnchor.constraint(equalTo: safe.topAnchor, constant: Self.grabberClearance),
            // Two circular page actions, the native flexible spacer, and the page dock's 2pt outer insets.
            actions.widthAnchor.constraint(equalToConstant: 2 * Self.controlSize + 2 * actions.innerActions.spacing + 4),
            actions.heightAnchor.constraint(equalToConstant: Self.controlSize),
            stack.topAnchor.constraint(equalTo: actions.bottomAnchor, constant: actions.innerActions.spacing),
        ]
        // The canonical portal may only move controls when this modal itself owns
        // a full-size window region. Its local surface consumes only control hits.
        surfaceRailConstraints = [
            actions.leftAnchor.constraint(equalTo: leftAnchor),
            actions.rightAnchor.constraint(equalTo: rightAnchor),
            actions.topAnchor.constraint(equalTo: topAnchor),
            actions.bottomAnchor.constraint(equalTo: bottomAnchor),
        ]
        NSLayoutConstraint.activate([
            left, right, stack.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ] + compactConstraints)
    }

    required init?(coder _: NSCoder) {
        nil
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    @objc private func navigationGeometryChanged(_ notification: Notification) {
        guard let window, (notification.object as? UIView)?.window === window else { return }
        setNeedsLayout()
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
        if window == nil {
            menuOwnership.retire()
        }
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
            menuOwnership.retire()
            actions.isHidden = true
            return
        }
        actions.isHidden = false
        if next?.capacity != placement?.capacity ||
            (next?.capacity == .overflow && !menuOwnership.isActive)
        {
            updateActions(for: next?.capacity, in: window)
        }
        guard next != placement else { return }
        placement = next
        NSLayoutConstraint.deactivate(compactConstraints + surfaceRailConstraints)
        railBodyTop?.isActive = false
        bodyLeft?.constant = next?.side == .left ? next?.reserved ?? 0 : 0
        bodyRight?.constant = next?.side == .right ? -(next?.reserved ?? 0) : 0
        if let next {
            railBodyTop?.isActive = true
            NSLayoutConstraint.activate(surfaceRailConstraints)
            actions.railRightInset = next.inset
            actions.railTopInset = next.top
            actions.railBottomInset = next.bottom
            actions.railAvailableHeight = next.availableHeight
            actions.layoutMode = next.side.rawValue
        } else {
            actions.layoutMode = "bottom"
            NSLayoutConstraint.activate(compactConstraints)
        }
    }

    /// Change composition rather than moving controls out of the admitted lane.
    private func updateActions(for capacity: Placement.Capacity?, in window: UIWindow) {
        menuOwnership.retire()
        if capacity == .overflow {
            actions.actions = [menuDescriptor] as NSArray
            guard let overflow = actions.contextualButtons[Self.overflowID] else { return }
            let menu = menuOwnership.begin()
            overflow.menu = UIMenu(children: descriptors.compactMap { descriptor -> UIAction? in
                guard let id = descriptor["id"] as? String,
                      let label = descriptor["label"] as? String,
                      let symbol = descriptor["systemImageName"] as? String else { return nil }
                return UIAction(title: label, image: UIImage(systemName: symbol)) { [weak self, weak overflow, weak window] _ in
                    // A displayed menu cannot borrow a later composition's window or control.
                    guard let self, let overflow, let window, placement?.capacity == .overflow,
                          menuOwnership.matches(menu), self.window === window,
                          actions.contextualButtons[Self.overflowID] === overflow,
                          NavigationSurfaceGeometry.isVisible(actions),
                          overflow.window === window, overflow.isEnabled,
                          NavigationSurfaceGeometry.isVisible(overflow), !overflow.bounds.isEmpty
                    else { return }
                    actions.onAction?(["id": id])
                }
            })
            overflow.showsMenuAsPrimaryAction = true
        } else if capacity == .unavailable {
            actions.actions = []
        } else {
            let appearance: [String: Any] = ["clearChrome": capacity != nil]
            actions.actions = descriptors.map { $0.merging(appearance) { _, value in value } } as NSArray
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
        guard ownsFullWindow, let rail else { return nil }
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
