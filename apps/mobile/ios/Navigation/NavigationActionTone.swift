import UIKit

/// Uses untinted system Glass and places action emphasis in the foreground only.
enum NavigationActionTone {
    /// Mirrors `appColors.danger` (#8a1c1c / #ffb4ab).
    static let destructiveTint = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? NavigationGlassPalette.rgbColor(red: 255, green: 180, blue: 171)
            : NavigationGlassPalette.rgbColor(red: 138, green: 28, blue: 28)
    }

    static func isProminent(_ action: NavigationActionDescriptor) -> Bool {
        action.primary && !action.destructive
    }

    /// The button surface before UIKit configuration, kept pure so host tests can pin it.
    enum Surface: Equatable {
        case plain, glass
    }

    /// Page actions and Back/Home keep a visible capsule on the clear rail container;
    /// neutral overflow ("더 보기") and root tabs stay plain.
    static func surface(for action: NavigationActionDescriptor, glassAvailable: Bool) -> Surface {
        guard glassAvailable, !action.rootTab else { return .plain }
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
        case .glass:
            if #available(iOS 26.0, *) {
                return .glass()
            }
            return .plain()
        }
    }

    static func foregroundColor(for action: NavigationActionDescriptor) -> UIColor {
        if action.destructive {
            return destructiveTint
        }
        if isProminent(action) {
            return NavigationGlassPalette.selectedRootTabForeground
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
