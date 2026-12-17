import UIKit

/// Only the shared native navigation snapshot supplies the physical side.
struct DateSelectionSheetRail: Equatable {
    enum Side: String {
        case left, right
    }

    let side: Side
    let laneWidth: CGFloat
    let railRightInset: CGFloat
    let top: CGFloat
    let bottom: CGFloat
    let windowWidth: CGFloat
    let windowHeight: CGFloat
    let authority: String?

    init?(_ payload: NSDictionary?) {
        func measurement(_ name: String) -> CGFloat? {
            guard let value = (payload?[name] as? NSNumber)?.doubleValue,
                  value.isFinite, value >= 0
            else { return nil }
            return CGFloat(value)
        }
        guard let name = payload?["side"] as? String, let side = Side(rawValue: name),
              let laneWidth = measurement("laneWidth"), let railRightInset = measurement("railRightInset"),
              let top = measurement("top"), let bottom = measurement("bottom"),
              let windowWidth = measurement("windowWidth"), let windowHeight = measurement("windowHeight"),
              laneWidth > 0, laneWidth < windowWidth,
              railRightInset < laneWidth, top + bottom < windowHeight
        else { return nil }
        self.side = side
        self.laneWidth = laneWidth
        self.railRightInset = railRightInset
        self.top = top
        self.bottom = bottom
        self.windowWidth = windowWidth
        self.windowHeight = windowHeight
        authority = payload?["authority"] as? String
    }
}

/// Uses the same native window-owned page capsule as route actions. The
/// date sheet controls presentation and validation, not rail centering.
final class DateSelectionSheetActionHost: UIView {
    private struct Placement: Equatable {
        let side: DateSelectionSheetRail.Side
        let inset: CGFloat
        let top: CGFloat
        let bottom: CGFloat
        let availableHeight: CGFloat
        let reserved: CGFloat
        let authority: String?
    }

    private static let grabberClearance: CGFloat = 16
    private static let calendarMinimumWidth: CGFloat = 7 * 44 + 12
    private static let controlSize = NavigationRootGlassBar.exteriorWidth
    private let keyboard = NavigationDockedKeyboard()
    private let actions = NavigationGlassSurfaceView(frame: .zero)
    private let descriptors: [[String: Any]]
    private var placement: Placement?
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
        cancel: @escaping () -> Void,
        done: @escaping () -> Void,
    ) {
        self.rail = rail
        descriptors = [
            Self.action(id: "cancel", label: copy.cancel, symbol: "xmark", primary: false),
            Self.action(id: "done", label: copy.done, symbol: "checkmark", primary: true),
        ]
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false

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
        setNeedsLayout()
    }
    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let next = measuredPlacement()
        guard next != placement else { return }
        let wasInert = placement?.authority?.hasPrefix("inert:") == true
        let inert = next?.authority?.hasPrefix("inert:") == true
        let onRail = next != nil
        let chromeChanged = onRail != (placement != nil)
        placement = next
        actions.dispatchRailAuthority = next?.authority
        if inert != wasInert || chromeChanged {
            let appearance: [String: Any] = ["disabled": inert, "clearChrome": onRail]
            actions.actions = descriptors.map { $0.merging(appearance) { _, value in value } } as NSArray
        }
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
    static func canPresentOnPhysicalRail(_ rail: DateSelectionSheetRail?, in window: UIWindow) -> Bool {
        guard let rail, matchesMountedRail(rail, in: window) else { return false }
        return measuredPlacement(
            rail: rail, windowFrame: window.bounds, hostFrame: window.bounds,
            hostBounds: window.bounds, safe: window.safeAreaLayoutGuide.layoutFrame,
        ) != nil
    }

    private func measuredPlacement() -> Placement? {
        guard let rail, let window,
              Self.matchesMountedRail(rail, in: window, dockedKeyboard: keyboard.frame(in: window))
        else { return nil }
        return Self.measuredPlacement(
            rail: rail, windowFrame: window.bounds, hostFrame: convert(bounds, to: window),
            hostBounds: bounds, safe: safeAreaLayoutGuide.layoutFrame, authority: liveAuthority(rail, in: window),
        )
    }

    /// Geometry chooses placement without giving a detached source dispatch authority.
    private static func matchesMountedRail(
        _ rail: DateSelectionSheetRail, in window: UIWindow, dockedKeyboard: CGRect? = nil,
    ) -> Bool {
        guard let mounted = NavigationSurfaceGeometry.mountedFrame(in: window, dockedKeyboard: dockedKeyboard),
              mounted.side == rail.side.rawValue else { return false }
        let edge = rail.side == .left
            ? mounted.frame.minX - window.bounds.minX
            : window.bounds.maxX - mounted.frame.maxX
        return abs(rail.railRightInset - edge) <= 1 && dockedKeyboard?.intersects(mounted.frame) != true
    }
    private func liveAuthority(_ rail: DateSelectionSheetRail, in window: UIWindow) -> String {
        guard let authority = rail.authority else { return "inert:unproven" }
        let receipt = authority.hasPrefix("inert:") ? String(authority.dropFirst(6)) : authority
        return NavigationSurfaceGeometry.matchesAttachedRail(receipt, side: rail.side.rawValue, in: window)
            ? authority : "inert:unproven"
    }

    private static func measuredPlacement(
        rail: DateSelectionSheetRail, windowFrame: CGRect, hostFrame: CGRect,
        hostBounds: CGRect, safe: CGRect, authority: String? = nil,
    ) -> Placement? {
        guard abs(windowFrame.width - rail.windowWidth) <= 1,
              abs(windowFrame.height - rail.windowHeight) <= 1,
              abs(hostFrame.minX - windowFrame.minX) <= 1,
              abs(hostFrame.maxX - windowFrame.maxX) <= 1,
              abs(hostFrame.minY - windowFrame.minY) <= 1,
              abs(hostFrame.maxY - windowFrame.maxY) <= 1,
              rail.railRightInset + controlSize <= rail.laneWidth + 1
        else { return nil }

        let safeEdge = rail.side == .left ? safe.minX - hostBounds.minX : hostBounds.maxX - safe.maxX
        let reserved = max(0, rail.laneWidth - safeEdge)
        let top = max(rail.top, safe.minY - hostBounds.minY)
        let bottom = max(rail.bottom, hostBounds.maxY - safe.maxY)
        // Two top-pinned controls share one run. Its trailing spacer is elastic only.
        let required = NavigationRailActionPlacement.contiguousHeight(controlCount: 2, controlHeight: controlSize)
        guard safe.width - reserved >= calendarMinimumWidth,
              windowFrame.height - top - bottom >= required
        else { return nil }
        return Placement(
            side: rail.side, inset: rail.railRightInset, top: top, bottom: bottom,
            availableHeight: windowFrame.height, reserved: reserved, authority: authority,
        )
    }
}
