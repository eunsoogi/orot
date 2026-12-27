import UIKit

/// Native chrome only. It never receives the original, the paint callbacks or a file grant.
@MainActor
final class MedicalDocumentViewerActionChrome: UIView {
    private let keyboard = NavigationDockedKeyboard()
    /// Under the buttons of a rail, and otherwise the title of the document it scrolls with.
    let counter = UILabel()
    private enum Mode: Equatable {
        case rail(MedicalDocumentViewerActionLayout), top([CGRect])
    }

    private var pageControls: PageControls?
    private var mode: Mode?
    private var overflow = false
    private var buttons: [Action: GlassIconButton] = [:]
    private var overflowButton: GlassIconButton?
    private var menuToken = UUID()
    private weak var ownerWindow: UIWindow?
    var activate: ((Action) -> Void)?
    override init(frame: CGRect) {
        super.init(frame: frame)
        isHidden = true
        accessibilityElementsHidden = true
        counter.adjustsFontForContentSizeCategory = true
        counter.isAccessibilityElement = true
        counter.accessibilityIdentifier = "medical-document-original-page-count"
        counter.minimumScaleFactor = 0.5
        NotificationCenter.default.addObserver(
            self, selector: #selector(geometryChanged(_:)),
            name: Notification.Name("OrotNavigationSurfaceGeometryDidChange"), object: nil,
        )
        if #available(iOS 17.0, *) {
            // The line of the buttons and the title follow the text size without a new window size.
            registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: Self, _) in
                view.superview?.setNeedsLayout()
            }
        }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        nil
    }

    deinit { NotificationCenter.default.removeObserver(self) }
    override func didMoveToWindow() {
        super.didMoveToWindow()
        retirePresentation()
        keyboard.changed = { [weak self] in self?.superview?.setNeedsLayout() }
        keyboard.attach(to: window)
        superview?.setNeedsLayout()
    }

    @objc private func geometryChanged(_ note: Notification) {
        guard let window, (note.object as? UIView)?.window === window else { return }
        superview?.setNeedsLayout()
    }

    /// Don't make the transparent scope a hit target over the document scroll view.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        super.hitTest(point, with: event) as? UIControl
    }

    func setPageControls(_ value: PageControls) {
        guard pageControls != value else { return }
        pageControls = value
        counter.text = value.counter
        refreshControls()
        superview?.setNeedsLayout()
    }

    /// On a proven side rail the buttons are in its lane; everywhere else they float over the
    /// document on the shared line. Close is always one of them or in their menu.
    func reconcile(safe: CGRect, admitsRail: Bool) -> MedicalDocumentViewerPlacement {
        let rail = admitsRail ? resolve(safe: safe) : nil
        let height = captionHeight(rail: rail)
        let actions: [Action] = pageControls == nil ? [.close] : [.close, .previous, .next]
        let needsMenu = rail.map { !$0.directFits(actions.count, captionHeight: height) }
            ?? (actions.count > FloatingTopActionGeometry.capacity(width: safe.width))
        let count = needsMenu ? 1 : actions.count
        let line = FloatingTopActionGeometry.line(in: self)
        let next = rail.map(Mode.rail) ?? .top(FloatingTopActionGeometry.frames(
            count: count, safe: safe, line: line, obstacles: FloatingTopActionGeometry.obstacles(in: self),
        ))
        if mode != next || window !== ownerWindow || needsMenu != overflow || (!needsMenu && buttons.count != actions.count) {
            retirePresentation()
            mode = next
            ownerWindow = window
            overflow = needsMenu
            mount(actions)
        }
        switch next {
        case let .top(frames):
            place(actions, at: frames)
            return .init(bounds: bounds, safe: safe, line: line, buttons: frames, titleHeight: height)
        case let .rail(rail):
            place(actions, at: (0 ..< count).map { rail.slot($0) })
            counter.isHidden = height == 0 || !rail.directFits(count, captionHeight: height)
            if !counter.isHidden {
                counter.frame = rail.slot(count, height: height)
                accessibilityElements?.append(counter)
            }
            return .init(lane: rail.body(in: safe))
        }
    }

    private func mount(_ actions: [Action]) {
        if overflow {
            let more = button("ellipsis", label: "추가 동작", id: "medical-document-original-more")
            overflowButton = more
            addSubview(more)
        } else {
            for action in actions {
                let control = button(action.symbol, label: action.label, id: action.identifier)
                control.onGlassIconPress = { [weak self, weak control] _ in
                    guard let self, let control, buttons[action] === control else { return }
                    dispatch(action, from: control)
                }
                buttons[action] = control
                addSubview(control)
            }
        }
        isHidden = false
        accessibilityElementsHidden = false
        refreshControls()
    }

    private func place(_ actions: [Action], at frames: [CGRect]) {
        let shown = overflowButton.map { [$0] } ?? actions.compactMap { buttons[$0] }
        for (control, frame) in zip(shown, frames) {
            control.frame = frame
        }
        accessibilityElements = shown
    }

    var isOnRail: Bool {
        if case .rail = mode {
            true
        } else {
            false
        }
    }

    func retirePresentation() {
        guard mode != nil else { return }
        mode = nil
        ownerWindow = nil
        menuToken = UUID()
        overflowButton?.menu = nil
        overflowButton?.removeFromSuperview()
        overflowButton = nil
        buttons.values.forEach { $0.removeFromSuperview() }
        buttons.removeAll()
        isHidden = true
        accessibilityElementsHidden = true
        accessibilityElements = nil
    }

    func withdraw() {
        retirePresentation()
        pageControls = nil
        counter.text = nil
        activate = nil
    }

    private func resolve(safe: CGRect) -> MedicalDocumentViewerActionLayout? {
        guard let window, window.isKeyWindow,
              let receipt = NavigationSurfaceGeometry.attachedRailReceipt(in: window),
              let mounted = NavigationSurfaceGeometry.mountedFrame(in: window),
              let side = MedicalDocumentViewerActionLayout.Side(rawValue: mounted.side),
              let superview, superview.window === window, frame == superview.bounds,
              bounds.origin == .zero, superview.bounds.origin == .zero else { return nil }
        let local = superview.convert(mounted.frame, from: window)
        let covered = keyboard.frame(in: window).map { superview.convert($0, from: window) }
        let verticalSafe = superview.convert(window.safeAreaLayoutGuide.layoutFrame, from: window)
        return MedicalDocumentViewerActionLayout(
            receipt: receipt, side: side, mounted: local, bounds: frame, safe: safe,
            verticalSafe: verticalSafe, keyboard: covered, target: NavigationRootGlassBar.exteriorWidth,
        )
    }

    /// Also gives the label its place: a caption of the rail or a title in the document.
    private func captionHeight(rail: MedicalDocumentViewerActionLayout?) -> CGFloat {
        guard pageControls?.counter != nil else {
            counter.isHidden = true
            return 0
        }
        counter.isHidden = false
        counter.textAlignment = rail == nil ? .natural : .center
        counter.numberOfLines = rail == nil ? 1 : 0
        counter.adjustsFontSizeToFitWidth = rail == nil
        counter.font = .preferredFont(forTextStyle: rail == nil ? .headline : .caption2)
        if rail != nil, counter.superview !== self {
            addSubview(counter)
        }
        let width = rail?.lane.width ?? .greatestFiniteMagnitude
        return ceil(counter.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    }

    private func dispatch(_ action: Action, from control: GlassIconButton) {
        guard let window, window === ownerWindow, window.windowScene?.activationState == .foregroundActive,
              control.window === window, control.isEnabled, NavigationSurfaceGeometry.isVisible(control),
              action == .close || pageControls?.allows(action) == true else { return }
        if case let .rail(layout) = mode {
            guard let superview, resolve(safe: superview.safeAreaLayoutGuide.layoutFrame) == layout,
                  layout.lane.contains(control.frame) else { return }
        }
        activate?(action)
    }

    private func refreshControls() {
        for (action, control) in buttons {
            control.disabled = action != .close && pageControls?.allows(action) != true
        }
        guard let more = overflowButton else { return }
        menuToken = UUID()
        let token = menuToken
        let actions: [Action] = pageControls == nil ? [.close] : Action.allCases
        var items = actions.map { action in
            UIAction(title: action.label, image: UIImage(systemName: action.symbol),
                     attributes: action == .close || pageControls?.allows(action) == true ? [] : .disabled)
            { [weak self, weak more] _ in
                guard let self, let more, overflowButton === more, token == menuToken else { return }
                dispatch(action, from: more)
            }
        }
        if let title = pageControls?.counter {
            items.insert(UIAction(title: title, attributes: .disabled) { _ in }, at: 0)
        }
        more.menu = UIMenu(children: items)
        more.showsMenuAsPrimaryAction = true
        more.accessibilityValue = pageControls?.counter
    }

    private func button(_ symbol: String, label: String, id: String) -> GlassIconButton {
        let control = GlassIconButton(frame: .zero)
        control.symbolName = symbol
        control.actionLabel = label
        control.actionTestID = id
        control.navigationAction = ["id": "page:\(id)", "label": label, "clearChrome": true]
        return control
    }
}
