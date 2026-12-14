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

/// Hosts the same Done action either inside the calendar header or on the
/// admitted physical Duo edge. Never portals above UIKit's presented sheet.
final class DateSelectionSheetActionHost: UIView {
    private struct Placement: Equatable {
        let side: DateSelectionSheetRail.Side
        let edge: CGFloat
        let top: CGFloat
        let reserved: CGFloat
    }

    private static let grabberClearance: CGFloat = 16
    private static let calendarMinimumWidth: CGFloat = 7 * 44 + 12
    private static let railGap: CGFloat = 6
    private let navigationItem: UINavigationItem
    private let inlineDone: UIBarButtonItem
    private let railDone: UIButton?
    private var placement: Placement?
    private var stackLeft: NSLayoutConstraint?
    private var stackRight: NSLayoutConstraint?
    private var actionLeft: NSLayoutConstraint?
    private var actionRight: NSLayoutConstraint?
    private var actionTop: NSLayoutConstraint?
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
        let item = UINavigationItem(title: copy.title)
        navigationItem = item
        let cancelItem = UIBarButtonItem(
            title: copy.cancel, image: nil, primaryAction: UIAction(title: copy.cancel) { _ in cancel() }, menu: nil,
        )
        cancelItem.accessibilityIdentifier = "date-selection-cancel"
        item.leftBarButtonItem = cancelItem
        let doneItem = UIBarButtonItem(
            title: copy.done, image: nil, primaryAction: UIAction(title: copy.done) { _ in done() }, menu: nil,
        )
        doneItem.style = .done
        doneItem.accessibilityIdentifier = "date-selection-done"
        inlineDone = doneItem
        item.rightBarButtonItem = doneItem
        railDone = NavigationActionDescriptor([
            "id": "page:date-selection-done", "label": copy.done,
            "accessibilityLabel": copy.done, "testID": "date-selection-done",
            "systemImageName": "checkmark", "primary": true,
        ]).map { action in
            NavigationGlassButton.make(for: action) { _ in done() }
        }
        super.init(frame: .zero)

        let navigation = UINavigationBar()
        navigation.items = [item]
        let stack = UIStackView(arrangedSubviews: [navigation] + body)
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        let safe = safeAreaLayoutGuide
        let left = stack.leftAnchor.constraint(equalTo: safe.leftAnchor)
        let right = stack.rightAnchor.constraint(equalTo: safe.rightAnchor)
        stackLeft = left
        stackRight = right
        NSLayoutConstraint.activate([
            left, right,
            stack.topAnchor.constraint(equalTo: safe.topAnchor, constant: Self.grabberClearance),
            stack.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ])
        if let railDone {
            railDone.isHidden = true
            addSubview(railDone)
            actionLeft = railDone.leftAnchor.constraint(equalTo: leftAnchor)
            actionRight = railDone.rightAnchor.constraint(equalTo: rightAnchor)
            let top = railDone.topAnchor.constraint(equalTo: topAnchor)
            actionTop = top
            NSLayoutConstraint.activate([
                top,
                railDone.widthAnchor.constraint(equalToConstant: NavigationRootGlassBar.exteriorWidth),
            ])
        }
    }

    required init?(coder _: NSCoder) {
        nil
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
        navigationItem.rightBarButtonItem = next == nil ? inlineDone : nil
        railDone?.isHidden = next == nil
        stackLeft?.constant = next?.side == .left ? next?.reserved ?? 0 : 0
        stackRight?.constant = next?.side == .right ? -(next?.reserved ?? 0) : 0
        actionLeft?.isActive = false
        actionRight?.isActive = false
        if let next {
            actionTop?.constant = next.top
            if next.side == .left {
                actionLeft?.constant = next.edge
                actionLeft?.isActive = true
            } else {
                actionRight?.constant = -next.edge
                actionRight?.isActive = true
            }
        }
    }

    /// Freeze the presenting style before UIKit presentation, using the same
    /// safe-width budget the measured full-window host will enforce.
    static func canPresentOnPhysicalRail(_ rail: DateSelectionSheetRail?, in window: UIWindow) -> Bool {
        guard let rail else { return false }
        return measuredPlacement(
            rail: rail, windowFrame: window.bounds, hostFrame: window.bounds,
            hostBounds: window.bounds, safe: window.safeAreaLayoutGuide.layoutFrame,
        ) != nil
    }

    private func measuredPlacement() -> Placement? {
        guard let rail, railDone != nil, let window else { return nil }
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
              abs(hostFrame.maxX - windowFrame.maxX) <= 1
        else { return nil }

        // A panel-local left/right edge is not a physical window edge.
        let safeEdge = rail.side == .left ? safe.minX - hostBounds.minX : hostBounds.maxX - safe.maxX
        let edge = rail.edge
        guard edge >= safeEdge + railGap else { return nil }
        let consumed = max(rail.laneWidth, edge + NavigationRootGlassBar.exteriorWidth + railGap)
        let reserved = max(0, consumed - safeEdge)
        let top = max(safe.minY + grabberClearance, windowFrame.minY + rail.top - hostFrame.minY)
        let bottom = min(safe.maxY, windowFrame.maxY - rail.bottom - hostFrame.minY)
        // The button factory promises a 48pt contextual tap target.
        guard safe.width - reserved >= calendarMinimumWidth,
              bottom - top >= 48
        else { return nil }
        return Placement(side: rail.side, edge: edge, top: top, reserved: reserved)
    }
}
