import UIKit

/// Orders contextual controls around the one flexible spacer: top-anchored page actions
/// lead it, default and bottom-anchored ones follow it. Without a top anchor the order is
/// the legacy `[Back, spacer, actions]` composition.
enum NavigationRailActionPlacement {
    static let contextualSpacing: CGFloat = 12

    /// Pinned actions form one contiguous run with no charged edge spacer.
    static func contiguousHeight(controlCount: Int, controlHeight: CGFloat) -> CGFloat {
        CGFloat(controlCount) * controlHeight + CGFloat(max(0, controlCount - 1)) * contextualSpacing
    }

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

    /// The shared pitch applies between real actions. A spacer at one outer edge is
    /// elastic clearance only; charging a fixed gap there makes a two-button rail
    /// over-constrained at its exact 108pt admission boundary. Keep the normal gaps
    /// on both sides when the spacer deliberately separates two groups.
    static func updateOuterSpacing(in stack: UIStackView, spacer: UIView) {
        let views = stack.arrangedSubviews
        let isRail = stack.axis == .vertical
        let edge: UIView? = if isRail, views.first === spacer {
            spacer
        } else if isRail, views.last === spacer, views.count > 1 {
            views[views.count - 2]
        } else {
            nil
        }
        for view in views {
            stack.setCustomSpacing(view === edge ? 0 : UIStackView.spacingUseDefault, after: view)
        }
    }
}
