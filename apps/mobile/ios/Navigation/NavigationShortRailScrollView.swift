import UIKit

/// Pages real controls in the remaining same-window rail, without inventing another surface.
final class NavigationShortRailScrollView: UIScrollView, UIScrollViewDelegate {
    private var planID: String?
    private var actionCache: [NavigationActionDescriptor] = []
    private var pages: [[UIButton]] = []
    private var pageViews: [UIView] = []

    init() {
        super.init(frame: .zero)
        accessibilityIdentifier = "navigation-short-rail"
        clipsToBounds = true
        isPagingEnabled = true
        showsVerticalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        delegate = self
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("Navigation rail is programmatic")
    }

    func install(
        _ plan: NSDictionary,
        side: String,
        window: UIWindow,
        host: UIView,
        actions: [NavigationActionDescriptor],
        dispatch: @escaping (String, UIButton) -> Void,
    ) -> Bool {
        guard side == plan["side"] as? String,
              let identity = plan["identity"] as? String,
              let source = plan["clip"] as? [String: NSNumber],
              let x = source["x"]?.doubleValue, let y = source["y"]?.doubleValue,
              let width = source["width"]?.doubleValue, let height = source["height"]?.doubleValue,
              [x, y, width, height].allSatisfy(\.isFinite),
              width >= NavigationGlassButton.minimumTouchTarget, height >= NavigationGlassButton.minimumTouchTarget,
              let ids = plan["pages"] as? [[String]], !ids.isEmpty,
              ids.allSatisfy({ !$0.isEmpty })
        else { return false }
        let keys = ids.flatMap(\.self)
        guard Set(keys).count == keys.count,
              Set(keys) == Set(actions.map(\.id)) else { return false }
        let raw = CGRect(x: x, y: y, width: width, height: height)
        let target = host.convert(raw, from: window)
        // The portal must really be mounted on the same side and contain the entire hit area.
        guard host.window === window, host.bounds.contains(target), window.bounds.contains(raw) else { return false }
        var descriptors: [[NavigationActionDescriptor]] = []
        for page in ids {
            let entries = page.compactMap { id in actions.first { $0.id == id } }
            let required = entries.reduce(CGFloat.zero) { sum, item in sum + NavigationGlassButton.railControlHeight(item, aperture: target.height) }
                + CGFloat(max(0, entries.count - 1)) * NavigationRailActionPlacement.contextualSpacing
            guard entries.count == page.count, required <= target.height else { return false }
            descriptors.append(entries)
        }
        if superview !== host {
            host.addSubview(self)
        }
        let previousID = pages.firstIndex { $0.contains { button in button.frame.height > 0 && self.owns(button) } }
            .flatMap { pages[$0].first?.accessibilityIdentifier }
        let rebuild = planID != identity || actionCache != actions || frame.size != target.size
        frame = target
        isHidden = false
        guard rebuild else { return true }
        planID = identity
        actionCache = actions
        pageViews.forEach { $0.removeFromSuperview() }
        pageViews = []
        pages = []
        for (index, entries) in descriptors.enumerated() {
            let page = UIView(frame: CGRect(x: 0, y: CGFloat(index) * target.height,
                                            width: target.width, height: target.height))
            addSubview(page)
            pageViews.append(page)
            var next: CGFloat = 0
            var buttons: [UIButton] = []
            for item in entries {
                let itemHeight = NavigationGlassButton.railControlHeight(item, aperture: target.height)
                let button = NavigationGlassButton.make(for: item, onSelection: dispatch)
                NavigationGlassButton.setUsesRightRail(true, for: item, button: button)
                NavigationGlassButton.setHeight(target.height, for: item, button: button, usesRightRail: true, railAperture: target.height)
                button.frame = CGRect(x: 0, y: next, width: target.width, height: itemHeight)
                if item.rootTab, item.selected {
                    let indicator = NavigationSelectionGlass()
                    page.addSubview(indicator)
                    indicator.move(to: button.frame.insetBy(dx: 2, dy: 2), animated: false, vertical: true)
                }
                page.addSubview(button)
                buttons.append(button)
                next += itemHeight + NavigationRailActionPlacement.contextualSpacing
            }
            pages.append(buttons)
        }
        contentSize = CGSize(width: target.width, height: target.height * CGFloat(pages.count))
        let preferred = previousID.flatMap { wanted in
            pages.firstIndex { $0.contains { $0.accessibilityIdentifier == wanted } }
        } ?? 0
        setContentOffset(CGPoint(x: 0, y: CGFloat(preferred) * target.height), animated: false)
        updateExposure()
        return true
    }

    func owns(_ button: UIButton) -> Bool {
        !isHidden && !isDragging && !isDecelerating && button.isDescendant(of: self)
            && bounds.contains(button.convert(button.bounds, to: self))
    }

    func scrollViewDidScroll(_: UIScrollView) {
        updateExposure()
    }

    private func updateExposure() {
        for (index, page) in pageViews.enumerated() {
            page.accessibilityElementsHidden = !bounds.contains(page.frame)
            for button in pages[index] {
                button.isAccessibilityElement = bounds.contains(button.convert(button.bounds, to: self))
            }
        }
    }

    override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
        guard bounds.height > 0, direction == .up || direction == .down else { return false }
        let now = Int((contentOffset.y / bounds.height).rounded())
        let next = now + (direction == .down ? 1 : -1)
        guard pages.indices.contains(next) else { return false }
        setContentOffset(CGPoint(x: 0, y: CGFloat(next) * bounds.height), animated: false)
        updateExposure()
        UIAccessibility.post(notification: .pageScrolled, argument: nil)
        return true
    }
}
