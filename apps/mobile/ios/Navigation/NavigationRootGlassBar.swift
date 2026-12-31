import UIKit

/// Preserves one joined Glass surface and moving selection while switching between bottom and side layouts.
final class NavigationRootGlassBar: UIVisualEffectView {
    static let exteriorWidth: CGFloat = 48
    /// Size the icon-only rail for its rendered destinations, never an obsolete tab count.
    static let railSpacing: CGFloat = 2
    var railHeight: CGFloat {
        CGFloat(buttons.count) * 52 + CGFloat(max(0, buttons.count - 1)) * Self.railSpacing
    }

    /// The common Back target plus its clear gap sit above the current root-tab surface.
    static let contextualBackGroupHeight: CGFloat = 52

    let compactMaterial = NavigationCompactBottomMaterial()
    private let stack = UIStackView()
    private let indicator = NavigationSelectionGlass()
    private var descriptors: [NavigationActionDescriptor] = []
    private var buttons: [UIButton] = []
    private var usesVerticalLayout = false
    private var previousWindowSelection: NavigationSelectionHistory?

    init() {
        super.init(effect: nil)
        contentView.addSubview(compactMaterial)
        accessibilityIdentifier = "navigation-root-tabs-glass-backdrop"
        layer.cornerRadius = 30
        layer.cornerCurve = .continuous
        clipsToBounds = true
        indicator.accessibilityIdentifier = "navigation-root-selection-indicator"
        indicator.isUserInteractionEnabled = false
        indicator.layer.cornerRadius = 24
        contentView.addSubview(indicator)
        stack.axis = .horizontal
        // Center the original 52pt hit targets; visible titles may request a taller surface.
        stack.alignment = .center
        stack.distribution = .fillEqually
        stack.spacing = 4
        stack.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            stack.topAnchor.constraint(equalTo: contentView.topAnchor),
            stack.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(motionPreferenceChanged),
                                               name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func render(_ actions: [NavigationActionDescriptor], animated: Bool, onAction: @escaping (String, UIButton) -> Void) {
        let (compositionChanged, tabChanged) = (descriptors.map(\.id) != actions.map(\.id), descriptors.selectedID != actions.selectedID)
        descriptors = actions
        if compositionChanged {
            for arrangedSubview in stack.arrangedSubviews {
                stack.removeArrangedSubview(arrangedSubview)
                arrangedSubview.removeFromSuperview()
            }
            buttons = actions.map { NavigationGlassButton.make(for: $0, onSelection: onAction) }
            buttons.forEach(stack.addArrangedSubview)
        }
        for (button, action) in zip(buttons, actions) {
            button.isEnabled = !action.disabled
            button.isSelected = action.selected
            button.accessibilityLabel = action.accessibilityLabel
            // Custom traits replace UIKit defaults, so disabled root tabs need the explicit trait too.
            var traits: UIAccessibilityTraits = action.selected ? [.button, .selected] : [.button]
            if action.disabled {
                traits.insert(.notEnabled)
            }
            button.accessibilityTraits = traits
            let color = NavigationActionTone.navigationContentColor(for: action)
            button.tintColor = color
            for content in button.subviews.compactMap({ $0 as? UIStackView }) {
                for child in content.arrangedSubviews {
                    if let icon = child as? UIImageView, let symbolName = action.systemImageName {
                        // Filled and outline symbols share the compact scale while selection keeps its existing tint.
                        icon.image = UIImage(systemName: symbolName, withConfiguration: AppSymbolSizing.configuration())
                        icon.tintColor = color
                    }
                    if let label = child as? UILabel {
                        label.text = action.label
                        label.font = NavigationTextMetrics.font(for: action, traits: button.traitCollection)
                        label.textColor = color
                        label.isHidden = usesVerticalLayout || !action.showsTitleWithSystemImage
                    }
                }
            }
        }
        // Resolve target geometry but preserve the presentation frame when rapid taps interrupt a move.
        stack.layoutIfNeeded()
        moveIndicator(animated: animated && tabChanged && !compositionChanged)
        // React Native may deliver actions before Auto Layout resolves the new button frames.
        setNeedsLayout()
    }

    /// Keeps measured bottom targets tall enough for uncapped Dynamic Type labels.
    func setBottomHeight(_ height: CGFloat) {
        for (button, action) in zip(buttons, descriptors) {
            NavigationGlassButton.setHeight(height, for: action, button: button, usesRightRail: usesVerticalLayout)
        }
    }

    /// The rail stays icon-only; a layout transition must not re-enable an icon-only bottom title.
    func setVerticalLayout(_ isVertical: Bool) {
        guard usesVerticalLayout != isVertical else { return }
        usesVerticalLayout = isVertical
        stack.axis = isVertical ? .vertical : .horizontal
        stack.spacing = isVertical ? Self.railSpacing : 4
        layer.cornerRadius = isVertical ? Self.exteriorWidth / 2 : 30
        // Keep the portal rail on its original full-height material.
        effect = isVertical ? NavigationCompactBottomMaterial.makeEffect() : nil
        compactMaterial.isHidden = isVertical
        for (button, action) in zip(buttons, descriptors) where action.rootTab {
            for content in button.subviews.compactMap({ $0 as? UIStackView }) {
                content.arrangedSubviews.compactMap { $0 as? UILabel }.forEach {
                    $0.isHidden = isVertical || !action.showsTitleWithSystemImage
                }
            }
        }
        setNeedsLayout()
        layoutIfNeeded()
    }

    private var selectedFrame: CGRect? {
        descriptors.firstIndex(where: \.selected).flatMap(frameForButton)
    }

    private func frameForButton(_ index: Int) -> CGRect? {
        guard buttons.indices.contains(index) else { return nil }
        guard buttons[index].bounds.width > 0, buttons[index].bounds.height > 0 else { return nil }
        let buttonFrame = buttons[index].convert(buttons[index].bounds, to: contentView)
        // The visual selection is a centered circle; the original rectangular hit target remains unchanged.
        // Bottom buttons are centered; the capsule owns that vertical center even during the first layout.
        let visualHeight = usesVerticalLayout ? buttonFrame.height : compactMaterial.frame.height
        guard visualHeight > 0 else { return nil }
        let centerY = usesVerticalLayout ? buttonFrame.midY : compactMaterial.frame.midY
        let diameter = max(0, min(buttonFrame.width, buttonFrame.height, visualHeight) - 4)
        return CGRect(x: buttonFrame.midX - diameter / 2, y: centerY - diameter / 2,
                      width: diameter, height: diameter)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let window else { return }
        // Routes own their bars; carry only selection identity across replacements in this window.
        let previous = NavigationSelectionHistory.last.object(forKey: window)
        // React applies final constraints after attachment; resume after that layout transaction.
        DispatchQueue.main.async { [weak self, weak window] in
            guard let self, let window, self.window === window else { return }
            previousWindowSelection = previous
            layoutIfNeeded()
            moveIndicator(animated: previous != nil)
        }
        setNeedsLayout()
    }

    override func willMove(toWindow nextWindow: UIWindow?) {
        if nextWindow == nil, let window, NavigationSelectionHistory.last.object(forKey: window)?.id == descriptors.selectedID {
            NavigationSelectionHistory.last.object(forKey: window)?.capture(indicator, vertical: usesVerticalLayout)
        }
        super.willMove(toWindow: nextWindow)
    }

    private func moveIndicator(animated: Bool) {
        guard let frame = selectedFrame else { indicator.isHidden = true; return }
        indicator.isHidden = false
        var resumeFrame: CGRect?
        if let previous = previousWindowSelection,
           let index = descriptors.firstIndex(where: { $0.id == previous.id }), let origin = frameForButton(index)
        {
            resumeFrame = previous.origin(fallback: origin, vertical: usesVerticalLayout)
        }
        previousWindowSelection = nil
        if let window, let id = descriptors.selectedID {
            NavigationSelectionHistory.last.setObject(NavigationSelectionHistory(id: id), forKey: window)
        }
        indicator.move(to: frame, animated: animated || resumeFrame != nil, vertical: usesVerticalLayout, origin: resumeFrame)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if !usesVerticalLayout {
            compactMaterial.update(in: contentView.bounds)
        }
        stack.layoutIfNeeded()
        // Compare final target geometry, not only bar size: initial child layout can arrive later.
        // The model frame already equals the destination during animation, so this preserves its presentation path.
        if let target = selectedFrame, previousWindowSelection != nil || indicator.isHidden || indicator.targetFrame != target {
            moveIndicator(animated: false)
        }
    }

    @objc private func motionPreferenceChanged() {
        if UIAccessibility.isReduceMotionEnabled {
            moveIndicator(animated: false)
        }
    }
}

/// Reconciles contextual controls beside the root material without replacing stable Back buttons.
extension NavigationGlassSurfaceView {
    func renderInnerActions(_ descriptors: [NavigationActionDescriptor], onAction: @escaping (String, UIButton) -> Void) {
        let back = descriptors.first { $0.id == "back" }
        let actions = descriptors.filter { $0.id != "back" }
        let desiredIDs = Set(descriptors.map(\.id))
        let removedIDs = contextualButtons.keys.filter { !desiredIDs.contains($0) }
        for id in removedIDs {
            guard let button = contextualButtons.removeValue(forKey: id) else { continue }
            innerActions.removeArrangedSubview(button)
            button.removeFromSuperview()
            contextualButtonWidthConstraints.removeValue(forKey: id)?.isActive = false
            contextualButtonFixedWidthConstraints.removeValue(forKey: id)?.isActive = false
        }

        for action in descriptors {
            let button: UIButton
            if let existing = contextualButtons[action.id] {
                button = existing
                NavigationGlassButton.update(button, for: action)
            } else {
                button = NavigationGlassButton.make(for: action, onSelection: onAction)
                contextualButtons[action.id] = button
            }
            NavigationGlassButton.updateMinimumWidth(for: action, button: button, usesRightRail: layoutMode != "bottom", constraints: &contextualButtonWidthConstraints)
            NavigationRailConstraints.updateFixedWidth(for: action, button: button, usesRightRail: layoutMode != "bottom", constraints: &contextualButtonFixedWidthConstraints)
            NavigationGlassButton.setHeight(bottomHeight, for: action, button: button, usesRightRail: layoutMode != "bottom")
        }
        let orderedViews = NavigationRailActionPlacement.orderedViews(
            back: back, actions: actions, spacer: innerActionsSpacer, buttons: contextualButtons,
        )
        for (index, view) in orderedViews.enumerated() {
            if innerActions.arrangedSubviews.indices.contains(index),
               innerActions.arrangedSubviews[index] === view
            {
                continue
            }
            if innerActions.arrangedSubviews.contains(where: { $0 === view }) {
                innerActions.removeArrangedSubview(view)
            }
            innerActions.insertArrangedSubview(view, at: index)
        }
        NavigationRailActionPlacement.updateOuterSpacing(in: innerActions, spacer: innerActionsSpacer)
    }
}
