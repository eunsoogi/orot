import UIKit

/// Maps a contextual action to its prominent, neutral or destructive appearance.
/// Destructive always wins over primary so a delete never renders as the brand task.
enum NavigationActionTone {
    /// Mirrors `appColors.danger` (#8a1c1c / #ffb4ab).
    static let destructiveTint = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? NavigationGlassPalette.rgbColor(red: 255, green: 180, blue: 171)
            : NavigationGlassPalette.rgbColor(red: 138, green: 28, blue: 28)
    }

    /// Mirrors `appColors.dangerSurface` (#fde8e8 / #48211f) for the non-Glass fallback.
    static let destructiveSurface = UIColor { traits in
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
    /// only the shared overflow ("더 보기") and root tabs stay plain.
    static func surface(for action: NavigationActionDescriptor, glassAvailable: Bool) -> Surface {
        if action.rootTab {
            return .plain
        }
        let pageAction = action.id.hasPrefix("page:") && action.id != "page:overflow"
        if glassAvailable {
            if isProminent(action) {
                return .prominentGlass
            }
            return action.destructive || pageAction || action.id == "back" || action.id == "home" ? .glass : .plain
        }
        if action.destructive {
            return .destructiveFilled
        }
        return isProminent(action) ? .filled : .plain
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

    static func foregroundColor(for action: NavigationActionDescriptor) -> UIColor {
        if action.destructive {
            return destructiveTint
        }
        if isProminent(action) {
            return .white
        }
        return action.rootTab && action.selected ? NavigationGlassPalette.selectedRootTabForeground : .label
    }

    static func tintColor(for action: NavigationActionDescriptor) -> UIColor {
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
        // Darken the brand tint in higher-contrast settings while retaining its hue.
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
}
