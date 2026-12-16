import UIKit

/// Shipping NavigationActionTone and NavigationActionDescriptor through Mac Catalyst:
/// context actions have untinted surfaces and destructive glyph tone wins over primary.
@main
struct NavigationActionToneHostRegression {
    static func action(_ id: String, primary: Bool = false, destructive: Bool = false, rootTab: Bool = false,
                       railAnchor: String? = nil, clearChrome: Bool? = true) -> NavigationActionDescriptor
    {
        var payload: [String: Any] = [
            "id": id, "label": id, "accessibilityLabel": id, "testID": id,
            "primary": primary, "destructive": destructive, "rootTab": rootTab,
        ]
        if let clearChrome {
            payload["clearChrome"] = clearChrome
        }
        if let railAnchor {
            payload["railAnchor"] = railAnchor
        }
        guard let descriptor = NavigationActionDescriptor(payload) else {
            preconditionFailure("\(id): payload must decode")
        }
        return descriptor
    }

    static func expect(_ descriptor: NavigationActionDescriptor, glass: NavigationActionTone.Surface,
                       fallback: NavigationActionTone.Surface, _ name: String)
    {
        let onGlass = NavigationActionTone.surface(for: descriptor, glassAvailable: true)
        let onFallback = NavigationActionTone.surface(for: descriptor, glassAvailable: false)
        precondition(onGlass == glass, "\(name): iOS 26 surface \(onGlass), expected \(glass)")
        precondition(onFallback == fallback, "\(name): fallback surface \(onFallback), expected \(fallback)")
        print("\(name): glass=\(onGlass) fallback=\(onFallback)")
    }

    static func luminance(_ color: UIColor) -> Double {
        var red: CGFloat = 0
        var green: CGFloat = 0
        var blue: CGFloat = 0
        var alpha: CGFloat = 0
        precondition(color.getRed(&red, green: &green, blue: &blue, alpha: &alpha))
        let linear = { (channel: CGFloat) -> Double in
            let value = Double(channel)
            return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }

    @MainActor
    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        // A secondary (emphasis) page action such as #3250 "내보내기" keeps neutral Glass.
        expect(action("page:diet-meal-export", railAnchor: "top"), glass: .glass, fallback: .plain, "secondary page action")
        expect(action("page:diet-add", primary: true), glass: .glass, fallback: .plain, "primary page action")
        expect(action("page:diet-meal-delete", primary: true, destructive: true, railAnchor: "bottom"),
               glass: .glass, fallback: .plain, "destructive page action")
        expect(action("page:overflow", primary: true), glass: .glass, fallback: .plain, "primary overflow")
        expect(action("page:overflow"), glass: .plain, fallback: .plain, "plain overflow")
        expect(action("back"), glass: .glass, fallback: .plain, "back")
        expect(action("home"), glass: .glass, fallback: .plain, "home")
        expect(action("tab-diet", rootTab: true), glass: .plain, fallback: .plain, "root tab")

        let sheet = action("page:confirm", primary: true, clearChrome: nil)
        expect(sheet, glass: .prominentGlass, fallback: .filled, "unmodified sheet confirmation")
        precondition(NavigationActionTone.foregroundColor(for: sheet) == .white, "legacy sheet contrast")
        let photo = action("page:delete", destructive: true, clearChrome: nil)
        expect(photo, glass: .glass, fallback: .destructiveFilled, "unmodified photo deletion")
        precondition(NavigationActionTone.legacyTint(for: photo) == NavigationActionTone.destructiveTint)
        let delete = action("page:diet-meal-delete", primary: true, destructive: true)
        precondition(NavigationActionTone.foregroundColor(for: delete) == NavigationActionTone.destructiveTint, "destructive glyph")
        let add = action("page:diet-add", primary: true)
        precondition(NavigationActionTone.foregroundColor(for: add) == NavigationGlassPalette.selectedRootTabForeground, "primary glyph")
        let styles: [UIUserInterfaceStyle] = [.light, .dark]
        let contrasts: [UIAccessibilityContrast] = [.normal, .high]
        for style in styles {
            for contrast in contrasts {
                let traits = UITraitCollection(traitsFrom: [
                    UITraitCollection(userInterfaceStyle: style),
                    UITraitCollection(accessibilityContrast: contrast),
                ])
                let backdrop = style == .dark ? UIColor.black : UIColor.white
                let base = luminance(backdrop)
                for descriptor in [delete, add] {
                    let foreground = NavigationActionTone.foregroundColor(for: descriptor).resolvedColor(with: traits)
                    let icon = luminance(foreground)
                    precondition((max(base, icon) + 0.05) / (min(base, icon) + 0.05) >= 3, "semantic navigation glyph contrast")
                }
            }
        }
        precondition(action("page:x").railAnchor == "default", "missing railAnchor decodes as default")
        print("navigation action tone: passed")
    }
}
