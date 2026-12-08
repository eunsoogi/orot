import UIKit

/// Shipping NavigationActionTone and NavigationActionDescriptor through Mac Catalyst:
/// every contextual page action keeps a visible capsule on the clear rail container,
/// destructive wins over primary, and only root tabs and the shared overflow stay plain.
@main
struct NavigationActionToneHostRegression {
    static func action(_ id: String, primary: Bool = false, destructive: Bool = false, rootTab: Bool = false,
                       railAnchor: String? = nil) -> NavigationActionDescriptor
    {
        var payload: [String: Any] = [
            "id": id, "label": id, "accessibilityLabel": id, "testID": id,
            "primary": primary, "destructive": destructive, "rootTab": rootTab,
        ]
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

    @MainActor
    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        // A secondary (emphasis) page action such as #3250 "내보내기" keeps neutral Glass.
        expect(action("page:diet-meal-export", railAnchor: "top"), glass: .glass, fallback: .plain, "secondary page action")
        expect(action("page:diet-add", primary: true), glass: .prominentGlass, fallback: .filled, "primary page action")
        expect(action("page:diet-meal-delete", primary: true, destructive: true, railAnchor: "bottom"),
               glass: .glass, fallback: .destructiveFilled, "destructive page action")
        expect(action("page:overflow", primary: true), glass: .prominentGlass, fallback: .filled, "primary overflow")
        expect(action("page:overflow"), glass: .plain, fallback: .plain, "plain overflow")
        expect(action("back"), glass: .glass, fallback: .plain, "back")
        expect(action("home"), glass: .glass, fallback: .plain, "home")
        expect(action("tab-diet", rootTab: true), glass: .plain, fallback: .plain, "root tab")

        let delete = action("page:diet-meal-delete", primary: true, destructive: true)
        precondition(NavigationActionTone.foregroundColor(for: delete) == NavigationActionTone.destructiveTint, "destructive glyph")
        precondition(NavigationActionTone.tintColor(for: delete) == NavigationActionTone.destructiveTint, "destructive tint")
        precondition(action("page:x").railAnchor == "default", "missing railAnchor decodes as default")
        print("navigation action tone: passed")
    }
}
