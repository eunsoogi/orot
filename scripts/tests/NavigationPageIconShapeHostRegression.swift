import UIKit

/// Shipping NavigationTextMetrics and NavigationActionTone through Mac Catalyst: icon-only
/// page actions such as diet add, undo delete and meal delete keep the circular capsule on the right
/// rail as in the bottom dock, on every Glass and fallback surface, while text controls keep
/// their own corner style.
@main
struct NavigationPageIconShapeHostRegression {
    static func action(_ id: String, primary: Bool = false, destructive: Bool = false,
                       systemImageName: String? = "plus", showsTitle: Bool = false) -> NavigationActionDescriptor
    {
        var payload: [String: Any] = [
            "id": id, "label": id, "accessibilityLabel": id, "testID": id,
            "primary": primary, "destructive": destructive, "showsTitleWithSystemImage": showsTitle,
        ]
        if let systemImageName {
            payload["systemImageName"] = systemImageName
        }
        guard let descriptor = NavigationActionDescriptor(payload) else {
            preconditionFailure("\(id): payload must decode")
        }
        return descriptor
    }

    /// Applies the shipping shape to a button configured like the shipping surface.
    @MainActor
    static func shape(_ descriptor: NavigationActionDescriptor, on surface: NavigationActionTone.Surface) -> UIButton.Configuration.CornerStyle? {
        let button = UIButton(type: .system)
        button.configuration = NavigationActionTone.configuration(for: surface)
        NavigationTextMetrics.applyPageIconShape(descriptor, to: button)
        return button.configuration?.cornerStyle
    }

    @MainActor
    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        let add = action("page:diet-add", primary: true)
        let undo = action("page:diet-undo-delete", systemImageName: "arrow.uturn.backward")
        let delete = action("page:diet-meal-delete", primary: true, destructive: true, systemImageName: "trash")
        let surfaces: [NavigationActionTone.Surface] = [.glass, .prominentGlass, .filled, .destructiveFilled, .plain]
        for descriptor in [add, undo, delete] {
            precondition(descriptor.isIconOnlyPageAction, "\(descriptor.id): must be an icon-only page action")
            for surface in surfaces {
                let style = shape(descriptor, on: surface)
                precondition(style == .capsule, "\(descriptor.id) on \(surface): corner \(String(describing: style)), expected capsule")
            }
            // The shipping surface for each tone, on Glass and on the non-Glass fallback.
            for glassAvailable in [true, false] {
                let surface = NavigationActionTone.surface(for: descriptor, glassAvailable: glassAvailable)
                precondition(shape(descriptor, on: surface) == .capsule, "\(descriptor.id) shipping \(surface) must be circular")
            }
            print("\(descriptor.id): capsule on every surface")
        }

        // Titled and non-page controls keep the surface's own corner style.
        let titled = action("page:diet-export", showsTitle: true)
        let back = action("back", systemImageName: "chevron.left")
        for descriptor in [titled, back] {
            let expected = NavigationActionTone.configuration(for: .glass).cornerStyle
            precondition(shape(descriptor, on: .glass) == expected, "\(descriptor.id): corner style must stay unchanged")
        }
        print("navigation page icon shape: passed")
    }
}
