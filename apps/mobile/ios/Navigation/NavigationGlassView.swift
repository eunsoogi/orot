import React
import UIKit

/// Keeps one native surface and its controls mounted while actions or measured placement change.
final class NavigationGlassSurfaceView: UIView {
    @objc var actions: NSArray = [] {
        didSet {
            let descriptors = actions.compactMap(NavigationActionDescriptor.init)
            guard descriptors != renderedActions else { return }
            render(descriptors)
        }
    }

    @objc var onAction: RCTBubblingEventBlock?
    @objc var onShortRailMount: RCTDirectEventBlock? {
        didSet { setNeedsLayout() }
    }

    @objc var shortRailMountRequest: NSDictionary? {
        didSet {
            if oldValue != shortRailMountRequest {
                shortRail.isHidden = true
                setNeedsLayout()
            }
        }
    }

    let shortRailMountAuthority = NavigationShortRailMountAuthority()
    @objc var railActionOwner: String?
    @objc var scrollRailPlan: NSDictionary? {
        didSet {
            if oldValue != scrollRailPlan {
                shortRail.isHidden = true
                updatePresentation()
            }
        }
    }

    @objc var pageMetricsRequest: NSDictionary = [:] {
        didSet { setNeedsLayout() }
    }

    @objc var onPageMetrics: RCTDirectEventBlock? {
        didSet { setNeedsLayout() }
    }

    var lastPageMetricsKey = ""
    var lastContextualBackResolution: String?
    @objc var isPageDock: Bool = false {
        didSet { updatePresentation() }
    }

    /// Overlay layout can change both portal admission and its published native frame.
    @objc var geometryLayoutRevision: String? {
        didSet { invalidateOverlayGeometry() }
    }

    @objc var layoutMode: String = "bottom" {
        didSet {
            updatePresentation()
            renderCurrentComposition(animated: false)
        }
    }

    @objc var railTopInset: CGFloat = 0 {
        didSet { updatePresentation() }
    }

    @objc var railBackTopInset: CGFloat = -1 {
        didSet { updatePresentation() }
    }

    @objc var railBottomInset: CGFloat = 0 {
        didSet { updatePresentation() }
    }

    @objc var railRightInset: CGFloat = 0 {
        didSet { updatePresentation() }
    }

    @objc var railAvailableHeight: CGFloat = 0 {
        didSet { updatePresentation() }
    }

    @objc var bottomHeight: CGFloat = 0 {
        didSet { updatePresentation() }
    }

    let rootBar = NavigationRootGlassBar()
    let shortRail = NavigationShortRailScrollView()
    let windowRailHost = NavigationWindowRailHost()
    override var isHidden: Bool {
        didSet { windowRailHost.isHidden = isHidden }
    }

    let innerActions = UIStackView()
    // The shared renderer keeps its flexible gap behind root tabs when Back is split out.
    let innerActionsSpacer = UIView()
    var renderedActions: [NavigationActionDescriptor] = []
    var actionDispatcher: ((String, UIButton) -> Void)?
    var contextualButtons: [String: UIButton] = [:]
    var contextualButtonWidthConstraints: [String: NSLayoutConstraint] = [:]
    var contextualButtonFixedWidthConstraints: [String: NSLayoutConstraint] = [:]
    var bottomPlacementConstraints: [NSLayoutConstraint] = []
    var railPlacementConstraints: [NSLayoutConstraint] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        configure()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        configure()
    }

    private func configure() {
        backgroundColor = .clear
        isOpaque = false
        rootBar.isHidden = true
        innerActions.isHidden = true
        innerActions.axis = .horizontal
        innerActions.alignment = .center
        innerActions.spacing = NavigationRailActionPlacement.contextualSpacing
        NavigationRailConstraints.configureFlexibleSpace(innerActionsSpacer, in: innerActions)
        for view in [rootBar, innerActions] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        bottomPlacementConstraints = [
            rootBar.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            rootBar.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            rootBar.centerYAnchor.constraint(equalTo: centerYAnchor),
            rootBar.heightAnchor.constraint(equalToConstant: 52),
            innerActions.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            innerActions.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            innerActions.centerYAnchor.constraint(equalTo: centerYAnchor),
            innerActions.heightAnchor.constraint(equalToConstant: 48),
        ]
        railPlacementConstraints = NavigationRailConstraints.make(rootBar: rootBar, innerActions: innerActions, host: self)
        observeNavigationTextSize()
        updatePresentation()
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updatePresentation()
    }

    override func layoutSubviews() {
        let host = layoutMode != "bottom" ? windowRailHost.mount(for: self, availableHeight: railAvailableHeight, side: layoutMode, width: portalWidth) : nil
        // A resize can reclamp the same portal before React changes any props.
        // Compare the exact anchor, not the frame, so a stable layout cannot reschedule itself.
        let rightPortalTopChanged = scrollRailPlan == nil && (host.map {
            layoutMode == "right" && contextualRailTop(hostHeight: $0.bounds.height, mountedToWindow: true) != railPlacementConstraints[6].constant
        } ?? false)
        if rootBar.superview !== (host ?? self) || rightPortalTopChanged {
            updatePresentation()
        }
        super.layoutSubviews()
        layoutMeasuredShortRail(in: host)
        NavigationPageMetrics.publish(pageMetricsRequest, width: bounds.width, traits: traitCollection, lastKey: &lastPageMetricsKey, emit: onPageMetrics)
        #if OROT_TESTS
            NavigationRailMountTestObservation.layout(owner: self, portal: windowRailHost)
        #endif
        publishNavigationGeometry(from: self)
    }

    func render(_ descriptors: [NavigationActionDescriptor]) {
        innerActions.accessibilityIdentifier = descriptors.allSatisfy { $0.id.hasPrefix("page:") } ? "navigation-page-action-toolbar" : "navigation-toolbar"
        let wasRoot = renderedActions.contains(where: \.rootTab)
        let isRoot = descriptors.contains(where: \.rootTab)
        let animated = !renderedActions.isEmpty
        renderedActions = descriptors
        let dispatch: (String, UIButton) -> Void = { [weak self] id, button in self?.dispatchOwnedRailAction(id, button: button) }
        actionDispatcher = dispatch
        // Selection updates retain the same indicator rather than fading recreated button backgrounds.
        if wasRoot, isRoot {
            updatePresentation()
            renderCurrentComposition(animated: animated)
            finishRendering()
            return
        }
        NavigationToolbarTransition.apply(to: self, animated: animated) {
            self.updatePresentation()
            self.renderCurrentComposition(animated: false)
            self.finishRendering()
        }
    }

    /// Keeps contextual Back sizing separate from the shared root-tab material in every layout.
    private func renderCurrentComposition(animated: Bool) {
        guard let actionDispatcher else { return }
        let hasRootTabs = renderedActions.contains(where: \.rootTab)
        guard hasRootTabs else {
            renderInnerActions(renderedActions, onAction: actionDispatcher)
            return
        }

        let contextualBack = renderedActions.filter { $0.id == "back" }
        let rootActions = renderedActions.filter { $0.id != "back" }
        rootBar.render(rootActions, animated: animated, onAction: actionDispatcher)
        // Action composition determines the rail height before its parent resolves frames.
        updatePresentation()
        renderInnerActions(contextualBack, onAction: actionDispatcher)
    }

    /// Only mounted buttons consume touches; the gaps remain available to the route underneath.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit is UIControl ? hit : nil
    }
}
