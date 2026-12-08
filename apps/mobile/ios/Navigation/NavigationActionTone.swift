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

    static func configuration(for action: NavigationActionDescriptor) -> UIButton.Configuration {
        if action.rootTab {
            return .plain()
        }
        if #available(iOS 26.0, *) {
            // Back and Home keep separate regular Glass surfaces; only the task action uses prominent Glass.
            if isProminent(action) {
                return .prominentGlass()
            }
            return action.destructive || action.id == "back" || action.id == "home" ? .glass() : .plain()
        }
        if action.destructive {
            var configuration = UIButton.Configuration.filled()
            configuration.background.backgroundColor = destructiveSurface
            configuration.background.strokeColor = destructiveTint
            configuration.background.strokeWidth = 1
            return configuration
        }
        return isProminent(action) ? .filled() : .plain()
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
