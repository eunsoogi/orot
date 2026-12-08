import UIKit

/// Orders contextual controls around the one flexible spacer: top-anchored page actions
/// lead it, default and bottom-anchored ones follow it. Without a top anchor the order is
/// the legacy `[Back, spacer, actions]` composition.
enum NavigationRailActionPlacement {
    static func orderedViews(
        back: NavigationActionDescriptor?,
        actions: [NavigationActionDescriptor],
        spacer: UIView,
        buttons: [String: UIButton],
    ) -> [UIView] {
        let top = actions.filter { $0.railAnchor == "top" }
        let rest = actions.filter { $0.railAnchor != "top" }
        var views: [UIView] = back.flatMap { buttons[$0.id] }.map { [$0] } ?? []
        views.append(contentsOf: top.compactMap { buttons[$0.id] })
        views.append(spacer)
        views.append(contentsOf: rest.compactMap { buttons[$0.id] })
        return views
    }
}
