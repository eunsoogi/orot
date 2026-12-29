import UIKit

extension MedicalDocumentViewerActionChrome {
    func installPager(_ actions: [Action], rail: MedicalDocumentViewerActionLayout) {
        guard let window, window === ownerWindow else { return }
        let descriptors = actions.compactMap { action in
            NavigationActionDescriptor([
                "id": action.rawValue, "label": action.label, "accessibilityLabel": action.label,
                "testID": action.identifier, "systemImageName": action.symbol, "clearChrome": true,
                "disabled": action != .close && pageControls?.allows(action) != true,
            ])
        }
        let clip = convert(rail.lane, to: window)
        guard let plan = NavigationShortRailScrollView.plan(side: rail.side.rawValue, clip: clip, actions: descriptors, owner: pagerOwner)
        else {
            pager.isHidden = true
            accessibilityElements = []
            return
        }
        isHidden = false
        accessibilityElementsHidden = false
        let installed = pager.install(plan, side: rail.side.rawValue, window: window, host: self, actions: descriptors) { [weak self, weak window] id, button in
            guard let self, let window, self.window === window, ownerWindow === window,
                  window.windowScene?.activationState == .foregroundActive,
                  let action = Action(rawValue: id), button.window === window,
                  button.isEnabled, pager.owns(button), NavigationSurfaceGeometry.isVisible(button),
                  action == .close || pageControls?.allows(action) == true,
                  case let .rail(layout) = mode, let superview,
                  resolve(safe: superview.safeAreaLayoutGuide.layoutFrame) == layout
            else { return }
            let center = CGPoint(x: button.bounds.midX, y: button.bounds.midY)
            guard let hit = window.hitTest(button.convert(center, to: window), with: nil),
                  hit === button || hit.isDescendant(of: button) else { return }
            activate?(action)
        }
        pager.isHidden = !installed
        accessibilityElements = installed ? [pager] : []
    }

    func resolve(safe: CGRect) -> MedicalDocumentViewerActionLayout? {
        guard let window, window.isKeyWindow,
              let receipt = NavigationSurfaceGeometry.attachedRailReceipt(in: window),
              let mounted = NavigationSurfaceGeometry.mountedFrame(in: window),
              let side = MedicalDocumentViewerActionLayout.Side(rawValue: mounted.side),
              mounted.frame.height > mounted.frame.width || NavigationSurfaceGeometry.attachedRailIsPaged(in: window),
              let superview, superview.window === window, frame == superview.bounds,
              bounds.origin == .zero, superview.bounds.origin == .zero else { return nil }
        let local = superview.convert(mounted.frame, from: window)
        let covered = keyboard.frame(in: window).map { superview.convert($0, from: window) }
        let verticalSafe = superview.convert(window.safeAreaLayoutGuide.layoutFrame, from: window)
        return MedicalDocumentViewerActionLayout(
            receipt: receipt, side: side, mounted: local, bounds: frame, safe: safe,
            verticalSafe: verticalSafe, keyboard: covered, target: NavigationRootGlassBar.exteriorWidth,
        )
    }

    /// Also gives the label its place: a caption of the rail or a title in the document.
    func captionHeight(rail: MedicalDocumentViewerActionLayout?, attach: Bool = true) -> CGFloat {
        guard pageControls?.counter != nil else {
            counter.isHidden = true
            return 0
        }
        counter.isHidden = false
        counter.textAlignment = rail == nil ? .natural : .center
        counter.numberOfLines = rail == nil ? 1 : 0
        counter.adjustsFontSizeToFitWidth = rail == nil
        counter.font = .preferredFont(forTextStyle: rail == nil ? .headline : .caption2)
        if attach, rail != nil, counter.superview !== self {
            addSubview(counter)
        }
        let width = rail?.lane.width ?? .greatestFiniteMagnitude
        return ceil(counter.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    }

    func button(_ symbol: String, label: String, id: String) -> GlassIconButton {
        let control = GlassIconButton(frame: .zero)
        control.symbolName = symbol
        control.actionLabel = label
        control.actionTestID = id
        control.navigationAction = ["id": "page:\(id)", "label": label, "clearChrome": true]
        return control
    }
}
