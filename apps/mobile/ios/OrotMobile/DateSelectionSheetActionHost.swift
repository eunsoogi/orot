import UIKit

/// Only the shared native navigation snapshot supplies the physical side.
struct DateSelectionSheetRail: Equatable {
    enum Side: String {
        case left, right
    }

    let side: Side
    let laneWidth: CGFloat
    let edge: CGFloat
    let top: CGFloat
    let bottom: CGFloat
    let windowWidth: CGFloat
    let windowHeight: CGFloat

    init?(_ payload: NSDictionary?) {
        func measurement(_ name: String) -> CGFloat? {
            guard let value = (payload?[name] as? NSNumber)?.doubleValue,
                  value.isFinite, value >= 0
            else { return nil }
            return CGFloat(value)
        }
        guard let name = payload?["side"] as? String, let side = Side(rawValue: name),
              let laneWidth = measurement("laneWidth"), let edge = measurement("edge"),
              let top = measurement("top"), let bottom = measurement("bottom"),
              let windowWidth = measurement("windowWidth"), let windowHeight = measurement("windowHeight"),
              laneWidth > 0, laneWidth < windowWidth,
              edge < laneWidth, top + bottom < windowHeight
        else { return nil }
        self.side = side
        self.laneWidth = laneWidth
        self.edge = edge
        self.top = top
        self.bottom = bottom
        self.windowWidth = windowWidth
        self.windowHeight = windowHeight
    }
}

/// Keeps one pair of native Glass controls in the calendar's current UIKit owner.
final class DateSelectionSheetActionHost: UIView {
    private struct Placement: Equatable {
        let side: DateSelectionSheetRail.Side
        let edge: CGFloat
        let top: CGFloat
        let reserved: CGFloat
    }

    private static let grabberClearance: CGFloat = 16
    private static let calendarMinimumWidth: CGFloat = 7 * 44 + 12
    private static let controlSize = NavigationRootGlassBar.exteriorWidth
    private static let actionGap: CGFloat = 12
    private let actions = UIStackView()
    private var placement: Placement?
    private var bodyLeft: NSLayoutConstraint?
    private var bodyRight: NSLayoutConstraint?
    private var railLeft: NSLayoutConstraint?
    private var railRight: NSLayoutConstraint?
    private var railTop: NSLayoutConstraint?
    private var railBodyTop: NSLayoutConstraint?
    private var compactConstraints: [NSLayoutConstraint] = []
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
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false

        let stack = UIStackView(arrangedSubviews: body)
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)

        actions.axis = .horizontal
        actions.spacing = Self.actionGap
        actions.translatesAutoresizingMaskIntoConstraints = false
        addSubview(actions)
        addAction(id: "cancel", label: copy.cancel, symbol: "xmark", primary: false, perform: cancel)
        addAction(id: "done", label: copy.done, symbol: "checkmark", primary: true, perform: done)

        let safe = safeAreaLayoutGuide
        let left = stack.leftAnchor.constraint(equalTo: safe.leftAnchor)
        let right = stack.rightAnchor.constraint(equalTo: safe.rightAnchor)
        bodyLeft = left
        bodyRight = right
        railLeft = actions.leftAnchor.constraint(equalTo: leftAnchor)
        railRight = actions.rightAnchor.constraint(equalTo: rightAnchor)
        railTop = actions.topAnchor.constraint(equalTo: topAnchor)
        railBodyTop = stack.topAnchor.constraint(equalTo: safe.topAnchor, constant: Self.grabberClearance)
        compactConstraints = [
            actions.rightAnchor.constraint(equalTo: safe.rightAnchor, constant: -Self.actionGap),
            actions.topAnchor.constraint(equalTo: safe.topAnchor, constant: Self.grabberClearance),
            stack.topAnchor.constraint(equalTo: actions.bottomAnchor, constant: Self.actionGap),
        ]
        NSLayoutConstraint.activate([
            left, right,
            stack.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ] + compactConstraints)
    }

    required init?(coder _: NSCoder) {
        nil
    }

    private func addAction(
        id: String, label: String, symbol: String, primary: Bool, perform: @escaping () -> Void,
    ) {
        guard let action = NavigationActionDescriptor([
            "id": "page:date-selection-\(id)", "label": label,
            "accessibilityLabel": label, "testID": "date-selection-\(id)",
            "systemImageName": symbol, "primary": primary,
        ]) else { return }
        let button = NavigationGlassButton.make(for: action) { _ in perform() }
        actions.addArrangedSubview(button)
        button.widthAnchor.constraint(equalToConstant: Self.controlSize).isActive = true
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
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
        placement = next
        NSLayoutConstraint.deactivate(compactConstraints)
        railLeft?.isActive = false
        railRight?.isActive = false
        railTop?.isActive = false
        railBodyTop?.isActive = false

        actions.axis = next == nil ? .horizontal : .vertical
        bodyLeft?.constant = next?.side == .left ? next?.reserved ?? 0 : 0
        bodyRight?.constant = next?.side == .right ? -(next?.reserved ?? 0) : 0
        if let next {
            railTop?.constant = next.top
            railTop?.isActive = true
            railBodyTop?.isActive = true
            if next.side == .left {
                railLeft?.constant = next.edge
                railLeft?.isActive = true
            } else {
                railRight?.constant = -next.edge
                railRight?.isActive = true
            }
        } else {
            NSLayoutConstraint.activate(compactConstraints)
        }
    }

    /// Choose the UIKit style once. The mounted host still has to prove its physical edges.
    static func canPresentOnPhysicalRail(_ rail: DateSelectionSheetRail?, in window: UIWindow) -> Bool {
        guard let rail else { return false }
        return measuredPlacement(
            rail: rail, windowFrame: window.bounds, hostFrame: window.bounds,
            hostBounds: window.bounds, safe: window.safeAreaLayoutGuide.layoutFrame,
        ) != nil
    }

    private func measuredPlacement() -> Placement? {
        guard let rail, let window else { return nil }
        return Self.measuredPlacement(
            rail: rail, windowFrame: window.bounds, hostFrame: convert(bounds, to: window),
            hostBounds: bounds, safe: safeAreaLayoutGuide.layoutFrame,
        )
    }

    private static func measuredPlacement(
        rail: DateSelectionSheetRail, windowFrame: CGRect, hostFrame: CGRect,
        hostBounds: CGRect, safe: CGRect,
    ) -> Placement? {
        guard abs(windowFrame.width - rail.windowWidth) <= 1,
              abs(windowFrame.height - rail.windowHeight) <= 1,
              abs(hostFrame.minX - windowFrame.minX) <= 1,
              abs(hostFrame.maxX - windowFrame.maxX) <= 1,
              rail.edge + controlSize <= rail.laneWidth + 1
        else { return nil }

        // The shared geometry already validates the rail segment. UIKit's
        // content safe area sizes the calendar, not the physical rail itself.
        let safeEdge = rail.side == .left ? safe.minX - hostBounds.minX : hostBounds.maxX - safe.maxX
        let reserved = max(0, rail.laneWidth - safeEdge)
        let top = max(hostBounds.minY, safe.minY, windowFrame.minY + rail.top - hostFrame.minY + hostBounds.minY)
        let bottom = min(safe.maxY, windowFrame.maxY - rail.bottom - hostFrame.minY + hostBounds.minY)
        guard safe.width - reserved >= calendarMinimumWidth,
              bottom - top >= 2 * controlSize + actionGap
        else { return nil }
        return Placement(side: rail.side, edge: rail.edge, top: top - hostBounds.minY, reserved: reserved)
    }
}
