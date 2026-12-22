import UIKit

/// Uses untinted system Glass and places action emphasis in the foreground only.
enum NavigationActionTone {
    /// Mirrors `appColors.danger` (#8a1c1c / #ffb4ab).
    static let destructiveTint = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? NavigationGlassPalette.rgbColor(red: 255, green: 180, blue: 171)
            : NavigationGlassPalette.rgbColor(red: 138, green: 28, blue: 28)
    }

    private static let destructiveSurface = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? NavigationGlassPalette.rgbColor(red: 72, green: 33, blue: 31)
            : NavigationGlassPalette.rgbColor(red: 253, green: 232, blue: 232)
    }

    static func isProminent(_ action: NavigationActionDescriptor) -> Bool {
        action.primary && !action.destructive
    }

    /// The button surface before UIKit configuration, kept pure so host tests can pin it.
    enum Surface: Equatable {
        case plain, glass, prominentGlass, filled, destructiveFilled
    }

    /// Page actions and Back/Home keep a visible capsule on the clear rail container;
    /// neutral overflow ("더 보기") and root tabs stay plain.
    static func surface(for action: NavigationActionDescriptor, glassAvailable: Bool) -> Surface {
        if action.rootTab {
            return .plain
        }
        if !action.clearChrome {
            if glassAvailable, isProminent(action) {
                return .prominentGlass
            }
            if !glassAvailable {
                if action.destructive {
                    return .destructiveFilled
                }
                return isProminent(action) ? .filled : .plain
            }
        }
        guard glassAvailable else { return .plain }
        let pageAction = action.id.hasPrefix("page:") && action.id != "page:overflow"
        return action.destructive || isProminent(action) || pageAction || action.id == "back" || action.id == "home" ? .glass : .plain
    }

    static func configuration(for action: NavigationActionDescriptor) -> UIButton.Configuration {
        var glassAvailable = false
        if #available(iOS 26.0, *) {
            glassAvailable = true
        }
        return configuration(for: surface(for: action, glassAvailable: glassAvailable))
    }

    static func configuration(for surface: Surface) -> UIButton.Configuration {
        switch surface {
        case .plain:
            return .plain()
        case .filled:
            return .filled()
        case .destructiveFilled:
            var configuration = UIButton.Configuration.filled()
            configuration.background.backgroundColor = destructiveSurface
            configuration.background.strokeColor = destructiveTint
            configuration.background.strokeWidth = 1
            return configuration
        case .glass, .prominentGlass:
            if #available(iOS 26.0, *) {
                return surface == .prominentGlass ? .prominentGlass() : .glass()
            }
            return .plain()
        }
    }

    static func foregroundColor(for action: NavigationActionDescriptor, clearChrome: Bool? = nil) -> UIColor {
        if action.destructive {
            return destructiveTint
        }
        if isProminent(action) {
            return (clearChrome ?? action.clearChrome) ? NavigationGlassPalette.selectedRootTabForeground : .white
        }
        return action.rootTab && action.selected ? NavigationGlassPalette.selectedRootTabForeground : .label
    }

    /// The accent and warning hues need more opacity than black or white to stay readable.
    static let disabledTintedOpacity: CGFloat = 0.7
    private static let disabledNeutralOpacity: CGFloat = 0.55

    /// The rail and dock draw their own icon and title, so UIKit cannot mute them for us.
    /// An unavailable action keeps its hue and only loses opacity; the button itself never changes.
    static func contentColor(for action: NavigationActionDescriptor, title: Bool = false) -> UIColor {
        let normal: UIColor = title && action.clearChrome ? .label : foregroundColor(for: action)
        // White belongs to the prominent fill, which UIKit replaces while the button is disabled.
        let whiteOnFill = action.appearsUnavailable && isProminent(action) && !action.clearChrome
        return muted(whiteOnFill ? .label : normal, for: action)
    }

    /// Back, Home and the root tabs share the page actions' muted look. Only the accent marks
    /// the selected tab here; its indicator is a separate view that never changes with this state.
    static func navigationContentColor(for action: NavigationActionDescriptor) -> UIColor {
        guard action.rootTab, action.selected else { return muted(.label, for: action) }
        return muted(action.appearsUnavailable
            ? NavigationGlassPalette.unavailableSelectedRootTabForeground
            : NavigationGlassPalette.selectedRootTabForeground, for: action)
    }

    private static func muted(_ base: UIColor, for action: NavigationActionDescriptor) -> UIColor {
        guard action.appearsUnavailable else { return base }
        let neutral = base == .label
        return UIColor { traits in
            let opacity = neutral && traits.accessibilityContrast != .high ? disabledNeutralOpacity : disabledTintedOpacity
            return base.resolvedColor(with: traits).withAlphaComponent(opacity)
        }
    }

    static func legacyTint(for action: NavigationActionDescriptor) -> UIColor? {
        guard !action.clearChrome else { return nil }
        if action.destructive {
            return destructiveTint
        }
        if isProminent(action) {
            return NavigationGlassPalette.primaryTint
        }
        return action.rootTab && action.selected ? NavigationGlassPalette.selectedRootTabForeground : .label
    }
}

/// Shares semantic native colors between grouped tabs and independent contextual controls.
enum NavigationGlassPalette {
    /// Color values use 8-bit channels; UIColor expects normalized 0...1 components.
    static func rgbColor(red: Int, green: Int, blue: Int) -> UIColor {
        UIColor(
            red: CGFloat(red) / 255,
            green: CGFloat(green) / 255,
            blue: CGFloat(blue) / 255,
            alpha: 1,
        )
    }

    static let primaryTint = UIColor { traits in
        traits.accessibilityContrast == .high
            ? rgbColor(red: 31, green: 93, blue: 184)
            : rgbColor(red: 49, green: 130, blue: 246)
    }

    static let selectedRootTabBackground = UIColor.secondarySystemFill
    static let selectedRootTabForeground = UIColor { traits in
        // Keep small selected labels readable by adapting the brand hue to appearance and contrast.
        let color: (Int, Int, Int) = if traits.userInterfaceStyle == .dark {
            traits.accessibilityContrast == .high ? (179, 208, 255) : (141, 187, 255)
        } else {
            (31, 93, 184)
        }
        return rgbColor(red: color.0, green: color.1, blue: color.2)
    }

    /// The selection indicator darkens a light backdrop, more so with Increase Contrast or Reduce
    /// Transparency. A deeper shade of the same hue stays above 3:1 there after muting.
    static let unavailableSelectedRootTabForeground = UIColor { traits in
        guard traits.userInterfaceStyle != .dark else {
            return selectedRootTabForeground.resolvedColor(with: traits)
        }
        return traits.accessibilityContrast == .high
            ? rgbColor(red: 21, green: 63, blue: 125)
            : rgbColor(red: 25, green: 76, blue: 151)
    }
}
