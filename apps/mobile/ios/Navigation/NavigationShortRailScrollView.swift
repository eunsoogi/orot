import React
import UIKit

/// Pages real controls in the remaining same-window rail, without inventing another surface.
final class NavigationShortRailScrollView: UIScrollView, UIScrollViewDelegate {
    private var planID: String?
    private var ownerID: String?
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

    /// The same page-packing policy is used by native-only sheets and the React bridge.
    static func plan(side: String, clip: CGRect, actions: [NavigationActionDescriptor], owner: String) -> NSDictionary? {
        guard clip.width >= NavigationGlassButton.minimumTouchTarget,
              clip.height >= NavigationGlassButton.minimumTouchTarget, !actions.isEmpty else { return nil }
        let gap = NavigationRailActionPlacement.contextualSpacing
        var pages: [[String]] = []
        var page: [String] = []
        var used: CGFloat = 0
        for action in actions {
            let size = NavigationGlassButton.railControlHeight(action, aperture: clip.height)
            if !page.isEmpty, used + gap + size > clip.height {
                pages.append(page)
                page = []
                used = 0
            }
            used += size + (page.isEmpty ? 0 : gap)
            page.append(action.id)
        }
        if !page.isEmpty {
            pages.append(page)
        }
        let identity = "\(owner):\(side):\(clip):\(pages)"
        return [
            "identity": identity, "owner": owner, "side": side,
            "clip": ["x": clip.minX, "y": clip.minY, "width": clip.width, "height": clip.height],
            "pages": pages,
        ]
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
              let owner = plan["owner"] as? String,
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
        let previousIndex = bounds.height > 0 ? Int((contentOffset.y / bounds.height).rounded()) : -1
        let previousID = ownerID == owner && pages.indices.contains(previousIndex)
            ? pages[previousIndex].first?.accessibilityIdentifier : nil
        let rebuild = planID != identity || actionCache != actions || frame.size != target.size
        frame = target
        isHidden = false
        guard rebuild else { return true }
        planID = identity
        ownerID = owner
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
        showsVerticalScrollIndicator = pages.count > 1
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
        UIAccessibility.post(notification: .pageScrolled, argument: "\(next + 1) / \(pages.count)")
        return true
    }
}

/// Reports actual mounted portal outcomes once per current request. State is
/// local to the native surface; a detached view cannot authorize an escape.
final class NavigationShortRailMountAuthority {
    private struct Receipt: Equatable {
        let request: String
        let plan: String
        let mounted: Bool
    }

    private var previous: Receipt?
    private var order = 0

    func publish(
        window: UIWindow?,
        request: NSDictionary?,
        plan: NSDictionary?,
        mounted: Bool,
        emit: RCTDirectEventBlock?,
    ) {
        guard window != nil,
              let emit,
              let requestID = request?["request"] as? String,
              let planID = plan?["identity"] as? String,
              request?["plan"] as? String == planID
        else {
            previous = nil
            return
        }
        let receipt = Receipt(request: requestID, plan: planID, mounted: mounted)
        guard receipt != previous else { return }
        previous = receipt
        order += 1
        emit(["request": requestID, "plan": planID, "order": order, "mounted": mounted])
    }
}

extension NavigationGlassSurfaceView {
    var portalWidth: CGFloat {
        let normal = NavigationRootGlassBar.exteriorWidth + railRightInset
        guard let bounds = window?.bounds,
              let clip = scrollRailPlan?["clip"] as? [String: NSNumber],
              let x = clip["x"]?.doubleValue, let width = clip["width"]?.doubleValue,
              x.isFinite, width.isFinite, width > 0
        else { return normal }
        let measured = layoutMode == "left" ? x + width - bounds.minX : bounds.maxX - x
        return max(normal, measured)
    }

    /// Native fit and React grant are distinct. Recovery must not expose a
    /// UIKit rail while its independently measured escape still owns the action.
    func layoutMeasuredShortRail(in host: UIView?) {
        let installed: Bool = if let plan = scrollRailPlan, let host, let window, let dispatch = actionDispatcher {
            shortRail.install(
                plan,
                side: layoutMode,
                window: window,
                host: host,
                actions: renderedActions,
                dispatch: dispatch,
            )
        } else {
            false
        }
        let granted = shortRailMountRequest.map {
            ($0["plan"] as? String) == (scrollRailPlan?["identity"] as? String) &&
                ($0["granted"] as? Bool) == true
        } ?? true
        shortRail.isHidden = !installed || !granted
        if installed, granted, let host {
            publishNavigationGeometry(from: host)
        }
        shortRailMountAuthority.publish(
            window: window,
            request: shortRailMountRequest,
            plan: scrollRailPlan,
            mounted: installed,
            emit: onShortRailMount,
        )
    }
}
