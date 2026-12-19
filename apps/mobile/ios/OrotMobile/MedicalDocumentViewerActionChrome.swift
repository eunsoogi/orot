import UIKit

/// Native chrome only. It never receives the original, the paint callbacks or a file grant.
@MainActor
final class MedicalDocumentViewerActionChrome: UIView {
    enum Action: String, CaseIterable {
        case close, previous, next
        var identifier: String {
            "medical-document-original-\(rawValue)"
        }

        var label: String {
            switch self {
            case .close: "닫기"
            case .previous: "이전 페이지"
            case .next: "다음 페이지"
            }
        }

        var symbol: String {
            switch self {
            case .close: "xmark"
            case .previous: "chevron.left"
            case .next: "chevron.right"
            }
        }
    }

    struct PageControls: Equatable {
        var previous: Bool
        var next: Bool
        var counter: String?
        func allows(_ action: Action) -> Bool {
            switch action {
            case .close: true
            case .previous: previous
            case .next: next
            }
        }
    }

    private let keyboard = NavigationDockedKeyboard()
    private let counter = UILabel()
    private var pageControls: PageControls?
    private var layout: MedicalDocumentViewerActionLayout?
    private var overflow = false
    private var buttons: [Action: GlassIconButton] = [:]
    private var overflowButton: GlassIconButton?
    private var menuToken = UUID()
    private weak var ownerWindow: UIWindow?
    private var rejectedReceipt: String?
    var activate: ((Action) -> Void)?
    override init(frame: CGRect) {
        super.init(frame: frame)
        isHidden = true
        accessibilityElementsHidden = true
        counter.textAlignment = .center
        counter.numberOfLines = 0
        counter.font = .preferredFont(forTextStyle: .caption2)
        counter.adjustsFontForContentSizeCategory = true
        counter.isAccessibilityElement = true
        counter.accessibilityIdentifier = "medical-document-original-page-count"
        addSubview(counter)
        NotificationCenter.default.addObserver(
            self, selector: #selector(geometryChanged(_:)),
            name: Notification.Name("OrotNavigationSurfaceGeometryDidChange"), object: nil,
        )
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        nil
    }

    deinit { NotificationCenter.default.removeObserver(self) }
    override func didMoveToWindow() {
        super.didMoveToWindow()
        retirePresentation()
        rejectedReceipt = nil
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

    /// The body frame changes only for the exact measured side; never guess a compact ink-free margin.
    func reconcile(safe: CGRect) -> CGRect {
        guard let window, let layout = resolve(safe: safe) else {
            retirePresentation()
            return safe
        }
        let height = captionHeight(width: layout.lane.width)
        let actions: [Action] = pageControls == nil ? [.close] : [.close, .previous, .next]
        let needsMenu = !layout.directFits(actions.count, captionHeight: height)
        if self.layout != layout || window !== ownerWindow || needsMenu != overflow ||
            (!needsMenu && buttons.count != actions.count)
        {
            retirePresentation()
            self.layout = layout
            ownerWindow = window
            overflow = needsMenu
            if needsMenu {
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
        if let overflowButton {
            overflowButton.frame = layout.slot(0)
        } else {
            for (index, action) in actions.enumerated() {
                buttons[action]?.frame = layout.slot(index)
            }
        }
        let visibleCount = needsMenu ? 1 : actions.count
        counter.isHidden = height == 0 || !layout.directFits(visibleCount, captionHeight: height)
        if !counter.isHidden {
            counter.frame = layout.slot(visibleCount, height: height)
        }
        var ordered: [Any] = overflowButton.map { [$0 as Any] } ?? actions.compactMap { buttons[$0].map { $0 as Any } }
        if !counter.isHidden {
            ordered.append(counter)
        }
        accessibilityElements = ordered
        return layout.body(in: safe)
    }

    var receipt: String? {
        layout?.receipt
    }

    func reject(_ receipt: String) {
        rejectedReceipt = receipt
    }

    func retirePresentation() {
        guard layout != nil else { return }
        layout = nil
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
              let receipt = NavigationSurfaceGeometry.attachedRailReceipt(in: window), receipt != rejectedReceipt,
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

    private func captionHeight(width: CGFloat) -> CGFloat {
        pageControls?.counter == nil ? 0 : ceil(counter.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    }

    private func dispatch(_ action: Action, from control: GlassIconButton) {
        guard let window, window === ownerWindow,
              window.windowScene?.activationState == .foregroundActive,
              let superview, let layout, resolve(safe: superview.safeAreaLayoutGuide.layoutFrame) == layout,
              control.window === window, control.isEnabled, NavigationSurfaceGeometry.isVisible(control),
              layout.lane.contains(control.frame),
              action == .close || pageControls?.allows(action) == true else { return }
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
