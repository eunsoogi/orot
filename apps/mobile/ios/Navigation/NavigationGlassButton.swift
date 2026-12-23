import UIKit

/// Builds native controls while keeping persistent selection exclusive to root tabs.
enum NavigationGlassButton {
    static let minimumTouchTarget: CGFloat = 44

    /// Normal rail height remains unchanged; a proven short page can compact to the shared hit minimum.
    static func railControlHeight(_ action: NavigationActionDescriptor, aperture: CGFloat = .infinity) -> CGFloat {
        min(action.rootTab ? 52 : 48, aperture)
    }

    /// Back uses its own text size; the taller root-tab surface must not inflate the contextual target.
    static func setHeight(_ height: CGFloat, for action: NavigationActionDescriptor, button: UIButton, usesRightRail: Bool, railAperture: CGFloat = .infinity) {
        let target = if !usesRightRail, action.isIconOnlyPageAction {
            NavigationTextMetrics.pageIconDiameter
        } else if usesRightRail {
            railControlHeight(action, aperture: railAperture)
        } else if action.id == "back" {
            NavigationTextMetrics.height(for: action, traits: button.traitCollection)
        } else {
            max(action.rootTab ? 52 : 48, height - (action.rootTab ? 8 : 0))
        }
        button.constraints.first { $0.identifier == "navigation-control-height" }?.constant = target
        NavigationTextMetrics.applyPageIconShape(action, to: button)
    }

    /// Keeps contextual controls at their shipping sizes except for the compact rail Home target.
    static func fixedWidth(for action: NavigationActionDescriptor, usesRightRail: Bool, traits: UITraitCollection) -> CGFloat? {
        if !usesRightRail, action.isIconOnlyPageAction {
            return NavigationTextMetrics.pageIconDiameter
        }
        // Page actions use icons and the same lane width as navigation on the rail.
        if usesRightRail, action.id.hasPrefix("page:") {
            return NavigationRootGlassBar.exteriorWidth
        }
        return switch action.id {
        case "back":
            usesRightRail ? NavigationRootGlassBar.exteriorWidth : NavigationTextMetrics.width(for: action, traits: traits)
        case "home":
            usesRightRail ? NavigationRootGlassBar.exteriorWidth : NavigationTextMetrics.width(for: action, traits: traits)
        default:
            nil
        }
    }

    /// A chrome icon and its spoken label are independent in either layout.
    static func setUsesRightRail(_ usesRightRail: Bool, for action: NavigationActionDescriptor, button: UIButton) {
        guard action.id == "home" || action.id == "back" else { return }
        for content in button.subviews.compactMap({ $0 as? UIStackView }) {
            content.arrangedSubviews.compactMap { $0 as? UILabel }.forEach {
                $0.isHidden = usesRightRail || !action.showsTitleWithSystemImage
            }
        }
    }

    /// Tracks localized primary titles while keeping one width constraint per stable action.
    static func updateMinimumWidth(for action: NavigationActionDescriptor, button: UIButton, usesRightRail: Bool, constraints: inout [String: NSLayoutConstraint]) {
        guard action.id != "home", action.id != "back" else { return }
        let compactPageAction = action.id == "page:overflow" || (usesRightRail && action.id.hasPrefix("page:"))
        let circular = !usesRightRail && action.isIconOnlyPageAction
        let minimumWidth = circular || (usesRightRail && compactPageAction) ? 44 : action.layoutWidth ?? NavigationTextMetrics.width(for: action, traits: button.traitCollection)
        let relation: NSLayoutConstraint.Relation = !circular && action.layoutWidth != nil && !usesRightRail ? .equal : .greaterThanOrEqual
        if let existing = constraints[action.id], existing.relation != relation {
            existing.isActive = false
            constraints.removeValue(forKey: action.id)
        }
        if let constraint = constraints[action.id] {
            constraint.constant = minimumWidth
        } else {
            let constraint = relation == .equal ? button.widthAnchor.constraint(equalToConstant: minimumWidth) : button.widthAnchor.constraint(greaterThanOrEqualToConstant: minimumWidth)
            // Measurements can arrive after a resize; allow temporary compression instead of conflicting constraints.
            if action.id.hasPrefix("page:"), relation != .equal {
                constraint.priority = .defaultHigh
            }
            constraint.isActive = true
            constraints[action.id] = constraint
        }
    }

    /// Creates a UIKit control once for a stable navigation action ID.
    static func make(for action: NavigationActionDescriptor, onAction: @escaping (String) -> Void) -> UIButton {
        make(for: action, onSelection: { id, _ in onAction(id) })
    }

    static func make(for action: NavigationActionDescriptor, onSelection: @escaping (String, UIButton) -> Void) -> UIButton {
        let button = UIButton(type: .system)
        configure(button, for: action)
        button.translatesAutoresizingMaskIntoConstraints = false
        let height: CGFloat = action.rootTab ? 52 : 48
        let heightConstraint = button.heightAnchor.constraint(equalToConstant: height)
        heightConstraint.identifier = "navigation-control-height"
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: minimumTouchTarget),
            heightConstraint,
        ])
        let symbolName = action.systemImageName ?? (action.id == "back" ? "chevron.backward" : nil)
        if action.rootTab || action.id == "home" || action.id == "back", let name = symbolName {
            let content = NavigationRootTabContent.make(
                label: action.label,
                symbolName: name,
                testID: action.testID,
                foregroundColor: action.rootTab && action.selected ? NavigationGlassPalette.selectedRootTabForeground : .label,
                titleSize: action.rootTab ? 12 : 11,
                showsTitle: action.showsTitleWithSystemImage,
            )
            button.addSubview(content)
            NSLayoutConstraint.activate([
                content.centerXAnchor.constraint(equalTo: button.centerXAnchor),
                content.centerYAnchor.constraint(equalTo: button.centerYAnchor),
            ])
        }
        button.addAction(UIAction(title: action.label) { [weak button] _ in
            // Dispatch follows the immutable action ID captured when the control is created.
            #if OROT_TESTS
                if action.testID == "navigation-page-action-overflow", UserDefaults.standard.string(forKey: "OROT_TEST_MENU_PRESENTATION") == "YES" {
                    TestLifecycleObservation.record("menu-native-dispatch", fields: ["actionID": action.id])
                }
            #endif
            if let button {
                onSelection(action.id, button)
            }
        }, for: .touchUpInside)

        return button
    }

    /// Updates a mounted control in place so UIKit keeps its active touch and Glass view identity.
    static func update(_ button: UIButton, for action: NavigationActionDescriptor) {
        configure(button, for: action)
        if action.rootTab || action.id == "home" || action.id == "back" {
            for content in button.subviews.compactMap({ $0 as? UIStackView }) {
                for child in content.arrangedSubviews {
                    if let icon = child as? UIImageView, let name = action.systemImageName {
                        icon.image = UIImage(systemName: name, withConfiguration: AppSymbolSizing.configuration())
                        icon.tintColor = action.rootTab && action.selected ? NavigationGlassPalette.selectedRootTabForeground : .label
                        icon.accessibilityIdentifier = "\(action.testID)-UIImageView"
                    }
                    if let label = child as? UILabel {
                        label.text = action.label
                        label.font = NavigationTextMetrics.font(for: action, traits: button.traitCollection)
                        label.textColor = action.rootTab && action.selected ? NavigationGlassPalette.selectedRootTabForeground : .label
                        label.accessibilityIdentifier = "\(action.testID)-UILabel"
                    }
                }
            }
        }
    }

    /// Reapplies descriptor-driven configuration without replacing the mounted UIButton.
    private static func configure(_ button: UIButton, for action: NavigationActionDescriptor) {
        // UIKit has no busy trait; VoiceOver receives the operation state as its value.
        button.accessibilityValue = action.busy ? NSLocalizedString("action.busy", tableName: "NativeInterfaceCopy", comment: "Accessible busy state") : nil
        let selectedRootTab = action.rootTab && action.selected
        var configuration = NavigationActionTone.configuration(for: action)
        if action.rootTab {
            // Selection is drawn once by the moving bar indicator, never by UIButton's automatic selected fill.
            configuration.background = .clear()
        }
        if action.rootTab || action.id == "home" || action.id == "back" {
            // Bound native symbols and labels independently from each button's target size.
            configuration.title = nil
            configuration.image = nil
            configuration.contentInsets = .zero
        } else {
            // Explicit content below bounds symbols while the configuration keeps Glass styling.
            configuration.title = nil
            configuration.image = nil
            configuration.contentInsets = NSDirectionalEdgeInsets(
                top: action.showsTitleWithSystemImage ? 5 : 12,
                leading: action.showsTitleWithSystemImage ? 5 : 12,
                bottom: action.showsTitleWithSystemImage ? 5 : 12,
                trailing: action.showsTitleWithSystemImage ? 5 : 12,
            )
        }
        if !action.clearChrome {
            configuration.baseForegroundColor = NavigationActionTone.foregroundColor(for: action)
        }
        button.configuration = configuration
        if !action.rootTab, action.id != "home", action.id != "back" {
            NavigationContextualActionContent.update(button, for: action)
        }
        // Root selection has its own moving surface; UIKit's automatic selected fill would duplicate it.
        if action.rootTab {
            button.automaticallyUpdatesConfiguration = false
        }
        button.accessibilityLabel = action.accessibilityLabel
        button.accessibilityHint = action.accessibilityHint
        button.accessibilityIdentifier = action.testID
        button.isEnabled = !action.disabled
        button.isSelected = selectedRootTab
        button.tintColor = NavigationActionTone.legacyTint(for: action)
        // Custom traits replace UIKit's defaults, so mirror disabled state for accessibility clients.
        var accessibilityTraits: UIAccessibilityTraits = [.button]
        if selectedRootTab {
            accessibilityTraits.insert(.selected)
        }
        if action.disabled {
            accessibilityTraits.insert(.notEnabled)
        }
        button.accessibilityTraits = accessibilityTraits
    }
}

extension NavigationGlassSurfaceView {
    /// The button belongs to this visible control host, not the surface that
    /// measured the side. A covered, removed or replaced host cannot forward it.
    @MainActor func dispatchOwnedRailAction(_ id: String, button: UIButton) {
        var event = ["id": id]
        if layoutMode != "bottom" {
            guard let window, button.window === window, button.isEnabled,
                  NavigationSurfaceGeometry.isVisible(self), NavigationSurfaceGeometry.isVisible(button),
                  scrollRailPlan != nil ? shortRail.owns(button) : (button.isDescendant(of: innerActions) || button.isDescendant(of: rootBar)),
                  renderedActions.contains(where: { $0.id == id && !$0.disabled && !$0.busy }), !button.bounds.isEmpty
            else { return }
            let center = CGPoint(x: button.bounds.midX, y: button.bounds.midY)
            guard let hit = window.hitTest(button.convert(center, to: window), with: nil),
                  hit === button || hit.isDescendant(of: button) else { return }
            event["railActionOwner"] = railActionOwner
        }
        onAction?(event)
    }
}
