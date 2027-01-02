import React
import UIKit

/// Reports the edge-to-edge navigation window geometry without participating in touch handling.
final class NavigationGeometryView: UIView {
    @objc var onGeometryChange: RCTDirectEventBlock? {
        didSet { publishGeometryIfNeeded() }
    }

    @objc var onLocalSurfaceChange: RCTDirectEventBlock? {
        didSet { localSurface.listenerChanged(self, send: onLocalSurfaceChange, previous: oldValue) }
    }

    private let localSurface = NavigationLocalSurfaceObservation()
    private var lastSnapshotData: Data?
    private var hasHinge: Bool?
    private var hingeProbe: UIInteraction?
    private var windowObservationID: String?
    private let keyboard: NavigationDockedKeyboard?
    private let systemSheet = NavigationSystemSheetObservation()

    /// Observe public hinge identity and the actual mounted controls, without inspecting route contents.
    private func observeWindowGeometry() {
        NotificationCenter.default.addObserver(self, selector: #selector(navigationFrameChanged),
                                               name: Notification.Name("OrotNavigationSurfaceGeometryDidChange"), object: nil)
        keyboard?.changed = { [weak self] in self?.publishGeometryIfNeeded() }
        systemSheet.ended = { [weak self] in
            // Ask UIKit for current regions again; it need not lay this sensor out after a sheet.
            self?.setNeedsUpdateConstraints()
            self?.setNeedsLayout()
            self?.publishGeometryIfNeeded()
        }
        if #available(iOS 27.1, *) {
            registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge, action: #selector(setNeedsLayout))
        }
    }

    @objc private func navigationFrameChanged(_ notification: Notification) {
        #if OROT_TESTS
            // Separate sender activity from same-window acceptance without altering notification delivery.
            let sameWindow = (notification.object as? UIView).map { $0.window != nil && $0.window === window } ?? false
            TestLifecycleObservation.record("navigation-frame-received", fields: ["sameWindow": sameWindow, "frame": notification.userInfo?["frame"] ?? [:]])
        #endif
        guard let source = notification.object as? UIView, let window, source.window === window
        else { return }
        publishGeometryIfNeeded()
    }

    override convenience init(frame: CGRect) {
        self.init(frame: frame, keyboard: NavigationDockedKeyboard())
    }

    init(frame: CGRect, keyboard: NavigationDockedKeyboard?) {
        self.keyboard = keyboard
        super.init(frame: frame)
        backgroundColor = .clear
        isOpaque = false
        if keyboard != nil {
            observeWindowGeometry()
        }
    }

    required init?(coder: NSCoder) {
        keyboard = NavigationDockedKeyboard()
        super.init(coder: coder)
        backgroundColor = .clear
        isOpaque = false
        observeWindowGeometry()
    }

    override func didMoveToSuperview() {
        super.didMoveToSuperview()
        localSurface.observe(self, send: onLocalSurfaceChange)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let keyboard else { localSurface.observe(self, send: onLocalSurfaceChange); return }
        let nextWindowID = window.map { NavigationSurfaceGeometry.windowObservationID(in: $0) }
        if let windowObservationID, windowObservationID != nextWindowID {
            onGeometryChange?(["windowDetached": windowObservationID])
        }
        windowObservationID = nextWindowID
        lastSnapshotData = nil
        observeHingeInWindow()
        keyboard.attach(to: window)
        setNeedsUpdateConstraints()
        setNeedsLayout()
        publishGeometryIfNeeded()
    }

    private func observeHingeInWindow() {
        guard #available(iOS 27.1, *) else { return }
        let oldProbe = hingeProbe
        hingeProbe = nil
        hasHinge = nil
        if let oldProbe {
            removeInteraction(oldProbe)
        }
        guard let window else {
            return
        }
        let probe = UIHingeInteraction { [weak self, weak window] interaction, update in
            guard let self, let window, self.window === window,
                  hingeProbe === interaction, interaction.view === self else { return }
            hasHinge = update.hinge != nil
            publishGeometryIfNeeded()
        }
        hingeProbe = probe
        addInteraction(probe)
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        publishGeometryIfNeeded()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        publishGeometryIfNeeded()
    }

    override func updateConstraints() {
        // UIKit re-runs this method when a reserved region read here changes activity or frame.
        publishGeometryIfNeeded()
        super.updateConstraints()
    }

    private func publishGeometryIfNeeded() {
        localSurface.observe(self, send: onLocalSurfaceChange)
        guard keyboard != nil, let onGeometryChange, let window,
              bounds.width > 0, bounds.height > 0
        else {
            return
        }
        let snapshot = geometryPayload(in: window)
        guard JSONSerialization.isValidJSONObject(snapshot),
              let data = try? JSONSerialization.data(
                  withJSONObject: snapshot,
                  options: [.sortedKeys],
              ),
              data != lastSnapshotData
        else {
            return
        }
        lastSnapshotData = data
        onGeometryChange(snapshot)
    }

    private func geometryPayload(in window: UIWindow) -> [String: Any] {
        var reservedRegionEntries: [[String: Any]] = []
        var reservedRegionsSupported = false
        if #available(iOS 27.1, *) {
            reservedRegionsSupported = true
            reservedRegionEntries += serializeReservedRegions(
                for: reservedRegions(kind: .division, options: .includeInactive),
                kind: "division",
                in: window,
            )
            reservedRegionEntries += serializeReservedRegions(
                for: reservedRegions(kind: .occlusion, options: .includeInactive),
                kind: "occlusion",
                in: window,
            )
        }

        var payload: [String: Any] = [
            // Keep the physical window domain distinct from a nested or safe-area-contracted sensor.
            "windowBounds": rectPayload(window.bounds),
            "viewportBounds": rectPayload(convert(bounds, to: window)),
            "safeAreaInsets": insetsPayload(window.safeAreaInsets),
            "reservedRegionsSupported": reservedRegionsSupported,
            "reservedRegions": reservedRegionEntries,
        ]
        payload["windowObservationID"] = windowObservationID.map { $0 as Any }
        if systemSheet.isPresented(in: window) {
            payload["systemSheetPresented"] = true
        }
        if reservedRegionsSupported {
            if let hasHinge {
                payload["hasHinge"] = hasHinge
            } else {
                payload["hingeObservationPending"] = true
            }
        }
        let sameWindowKeyboard = keyboard?.frame(in: window)
        if let frame = sameWindowKeyboard {
            payload["dockedKeyboardFrame"] = rectPayload(frame)
        }
        if let mounted = NavigationSurfaceGeometry.mountedFrame(in: window, dockedKeyboard: sameWindowKeyboard) {
            payload["attachedRailReceipt"] = NavigationSurfaceGeometry.attachedRailReceipt(in: window)
            payload["attachedRailIsPaged"] = NavigationSurfaceGeometry.attachedRailIsPaged(in: window) ? true : nil
            payload["navigationFrame"] = rectPayload(mounted.frame)
            payload["navigationSide"] = mounted.side
            if mounted.side != "bottom" {
                payload["navigationWidth"] = Double(mounted.frame.width)
            }
        }
        if let frame = systemTopBarFrame(in: window) {
            payload["systemTopBarFrame"] = rectPayload(frame)
        }
        return payload
    }

    private func systemTopBarFrame(in window: UIWindow) -> CGRect? {
        if #available(iOS 27.1, *), window.traitCollection.verticalBarEdge != .unspecified {
            return nil
        }
        guard let scene = window.windowScene, let manager = scene.statusBarManager, !manager.isStatusBarHidden else { return nil }
        let sceneSpace: any UICoordinateSpace = if #available(iOS 26.0, *) {
            scene.effectiveGeometry.coordinateSpace
        } else {
            scene.coordinateSpace
        }
        let frame = window.convert(manager.statusBarFrame, from: sceneSpace)
        guard !frame.isEmpty, frame.width > frame.height, [frame.minX, frame.minY, frame.width, frame.height].allSatisfy(\.isFinite) else { return nil }
        return frame
    }

    #if OROT_TESTS
        /// This fresh UIKit sample stays unavailable when the owning window is ambiguous.
        static func testVerticalIndicator(in window: UIWindow, visibleKeys: [UIWindow]) -> Bool? {
            guard #available(iOS 27.1, *), visibleKeys.count == 1, visibleKeys.first === window else { return nil }
            return window.traitCollection.verticalBarEdge != .unspecified
        }
    #endif

    @available(iOS 27.1, *)
    private func serializeReservedRegions(
        for regions: [UIView.ReservedRegion],
        kind: String,
        in window: UIWindow,
    ) -> [[String: Any]] {
        regions.map { region in
            [
                "id": String(describing: region.id),
                "kind": kind,
                "frame": rectPayload(window.convert(region.frame, from: self)),
                "margins": insetsPayload(region.margins),
                "isActive": region.isActive,
            ]
        }
    }
}
