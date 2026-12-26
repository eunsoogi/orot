import UIKit

/// Native chrome only. It never receives the original, the paint callbacks or a file grant.
@MainActor
final class MedicalDocumentViewerActionChrome: UIView {
    let keyboard = NavigationDockedKeyboard()
    /// Under the buttons of a rail, and otherwise the title of the document it scrolls with.
    let counter = UILabel()
    enum Mode: Equatable {
        case rail(MedicalDocumentViewerActionLayout), top([CGRect])
    }

    var pageControls: PageControls?
    var mode: Mode?
    private var overflow = false
    private var pagedRail = false
    let pager = NavigationShortRailScrollView()
    let pagerOwner = UUID().uuidString
    private var buttons: [Action: GlassIconButton] = [:]
    private var overflowButton: GlassIconButton?
    private var menuToken = UUID()
    weak var ownerWindow: UIWindow?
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
        let hit = super.hitTest(point, with: event)
        if let hit, !pager.isHidden, hit === pager || hit.isDescendant(of: pager) {
            return hit
        }
        return hit as? UIControl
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
        // A detached or unresolved native contour is not positive evidence of
        // a top lane. Hide its old targets until this same window proves the
        // next owner; ordinary bottom geometry still replaces the side.
        if rail == nil, admitsRail, let window, window === ownerWindow,
           case let .rail(previous) = mode,
           NavigationSurfaceGeometry.mountedFrame(in: window)?.side != "bottom"
        {
            isHidden = true
            accessibilityElementsHidden = true
            let titleHeight = captionHeight(rail: nil)
            let retainedBody = previous.body(in: safe).intersection(safe)
            return .init(lane: retainedBody.width > 0 ? retainedBody : safe, titleHeight: titleHeight)
        }
        if rail == nil, admitsRail, let window,
           NavigationSurfaceGeometry.attachedRailReceipt(in: window) != nil,
           let mounted = NavigationSurfaceGeometry.mountedFrame(in: window),
           mounted.side == "left" || mounted.side == "right"
        {
            // The attached axis and document cannot share a usable body.
            // Keep the document readable without claiming a top hit target.
            retirePresentation()
            return .init(lane: safe, titleHeight: captionHeight(rail: nil))
        }
        let railHeight = captionHeight(rail: rail, attach: false)
        let actions: [Action] = pageControls == nil ? [.close] : [.close, .previous, .next]
        let needsPager = rail.map { !$0.directFits(actions.count, captionHeight: railHeight) } ?? false
        let needsMenu = rail == nil && actions.count > FloatingTopActionGeometry.capacity(width: safe.width)
        let height = needsPager ? captionHeight(rail: nil) : captionHeight(rail: rail)
        let count = needsMenu ? 1 : actions.count
        let line = FloatingTopActionGeometry.line(in: self)
        let next = rail.map(Mode.rail) ?? .top(FloatingTopActionGeometry.frames(
            count: count, safe: safe, line: line, obstacles: FloatingTopActionGeometry.obstacles(in: self),
        ))
        let keepsPager = needsPager && pagedRail && window === ownerWindow
        if !keepsPager, mode != next || window !== ownerWindow || needsMenu != overflow ||
            needsPager != pagedRail || (!needsMenu && buttons.count != actions.count)
        {
            retirePresentation()
            ownerWindow = window
            overflow = needsMenu
            pagedRail = needsPager
            if !needsPager {
                mount(actions)
            }
        }
        mode = next
        isHidden = false
        accessibilityElementsHidden = false
        switch next {
        case let .top(frames):
            place(actions, at: frames)
            return .init(bounds: bounds, safe: safe, line: line, buttons: frames, titleHeight: height)
        case let .rail(rail):
            if needsPager {
                installPager(actions, rail: rail)
                // The counter stays in the document when the physical lane can
                // only hold the actionable pages, instead of dropping it.
                return .init(lane: rail.body(in: safe), titleHeight: height)
            }
            place(actions, at: (0 ..< count).map { rail.slot($0) })
            counter.isHidden = height == 0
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
        pager.isHidden = true
        pager.removeFromSuperview()
        pagedRail = false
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
}
