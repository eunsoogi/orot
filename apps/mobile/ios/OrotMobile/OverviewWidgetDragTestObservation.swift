#if OROT_TESTS
    import UIKit

    /// Samples the real held card and native Glass surface through the existing navigation observer.
    /// No gesture decisions, layout, accessibility labels, record contents or storage are changed.
    @MainActor
    final class OverviewWidgetDragTestObservation: NSObject {
        static let shared = OverviewWidgetDragTestObservation()
        private let holds = NSMapTable<UIGestureRecognizer, NSString>(keyOptions: [.weakMemory, .objectPointerPersonality], valueOptions: .strongMemory)
        private var samples: [[String: Any]] = []
        private var events: [[String: Any]] = []
        private let choices = ["sleep", "heartRate", "bodyMass"]

        /// Keep all non-widget navigation observations bit-for-bit on their original path.
        nonisolated static func include(in original: [String: Any]) -> [String: Any] {
            let settings = UserDefaults.standard
            guard settings.string(forKey: "OROT_TEST_OVERVIEW_WIDGET_OBSERVATION") == "YES",
                  settings.string(forKey: "OROT_E2E_PROBE") == "medical-appointment-app-navigation" else { return original }
            var result = original
            result["overviewWidgetDrag"] = MainActor.assumeIsolated { shared.snapshot() }
            return result
        }

        func snapshot() -> [String: Any] {
            let now = Date().timeIntervalSince1970 * 1000
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
                .filter { $0.isKeyWindow && !$0.isHidden && $0.alpha > 0.01 }
            guard windows.count == 1, let window = windows.first else {
                return ["atMs": now, "status": "window-unavailable", "samples": samples, "events": events]
            }
            let identifiers = ["overview-metric-grid", "overview-widget-insertion-slot", "overview-widget-insertion-material"] +
                choices.flatMap { ["overview-metric-tile-\($0)", "overview-widget-card-gesture-\($0)"] }
            var views: [String: [UIView]] = [:]
            var pending = [window as UIView]
            var visited = 0
            while !pending.isEmpty, visited < 2048 {
                let view = pending.removeLast()
                visited += 1
                if let id = view.accessibilityIdentifier, identifiers.contains(id) {
                    // React Native puts a legacy native view's identifier on its Fabric shell too; keep only the real view.
                    if let shell = view.superview, shell.accessibilityIdentifier == id {
                        views[id]?.removeAll { $0 === shell }
                    }
                    views[id, default: []].append(view)
                }
                pending.append(contentsOf: view.subviews)
            }
            func unique(_ id: String) -> UIView? {
                guard let matches = views[id], matches.count == 1 else { return nil }
                return matches.first
            }
            let recognized = choices.compactMap { choice -> (String, UIGestureRecognizer)? in
                guard let surface = unique("overview-widget-card-gesture-\(choice)") else { return nil }
                let recognizers = (surface.gestureRecognizers ?? []).filter { $0 is UILongPressGestureRecognizer }
                guard recognizers.count == 1, let recognizer = recognizers.first else { return nil }
                if holds.object(forKey: recognizer) == nil {
                    holds.setObject(choice as NSString, forKey: recognizer)
                    recognizer.addTarget(self, action: #selector(observeHold(_:)))
                }
                return (choice, recognizer)
            }
            let active = recognized.filter { $0.1.state == .began || $0.1.state == .changed }
            let markers = views["overview-widget-insertion-slot"] ?? []
            let materials = views["overview-widget-insertion-material"] ?? []
            var tiles: [String: Any] = [:]
            for choice in choices {
                if let tile = unique("overview-metric-tile-\(choice)") {
                    tiles[choice] = NavigationGeometryTestObservation.finiteRect(tile.convert(tile.bounds, to: window))
                }
            }
            let grid = unique("overview-metric-grid")
            if active.count == 1, let (choice, recognizer) = active.first {
                let point = recognizer.location(in: window)
                let lift = unique("overview-metric-tile-\(choice)")
                let other = unique("overview-metric-tile-\(choice == "sleep" ? "heartRate" : "sleep")")
                let marker = unique("overview-widget-insertion-slot")
                let material = unique("overview-widget-insertion-material") as? ComposerGlassSurfaceView
                let nativeFrame: (UIView?) -> [String: Any] = { view in
                    guard let view else { return [:] }
                    return NavigationGeometryTestObservation.finiteRect(view.convert(view.bounds, to: window))
                }
                var sample: [String: Any] = [
                    "atMs": now, "choice": choice, "pointX": point.x, "pointY": point.y,
                    "grid": nativeFrame(grid), "tiles": tiles, "lift": nativeFrame(lift), "other": nativeFrame(other),
                    "marker": nativeFrame(marker), "material": nativeFrame(material),
                    "markerCount": markers.count, "materialCount": materials.count,
                    "tileCount": choices.reduce(0) { $0 + (views["overview-metric-tile-\($1)"]?.count ?? 0) },
                    "truncated": !pending.isEmpty,
                ]
                if let marker, let lift {
                    sample["visibleMarker"] = NavigationGeometryTestObservation.finiteRect(visibleFrame(of: marker, in: window))
                    sample["liftAboveMarker"] = paintsAbove(lift, marker)
                    sample["markerIgnoresTouch"] = marker.hitTest(CGPoint(x: marker.bounds.midX, y: marker.bounds.midY), with: nil) == nil
                }
                if let material, #available(iOS 26.0, *) {
                    sample["usesGlassEffect"] = material.effect is UIGlassEffect
                    sample["opticalRadius"] = material.effectiveRadius(corner: .topLeft)
                    sample["materialIgnoresTouch"] = material.hitTest(CGPoint(x: material.bounds.midX, y: material.bounds.midY), with: nil) == nil
                    sample["materialAccessible"] = material.isAccessibilityElement
                }
                samples.append(sample)
                if samples.count > 16 {
                    samples.removeFirst(samples.count - 16)
                }
            }
            return ["atMs": now, "status": pending.isEmpty ? "available" : "truncated", "holdCount": recognized.count,
                    "activeCount": active.count, "markerCount": markers.count, "materialCount": materials.count,
                    "tiles": tiles, "grid": grid.map { NavigationGeometryTestObservation.finiteRect($0.convert($0.bounds, to: window)) } ?? [:],
                    "reduceMotion": UIAccessibility.isReduceMotionEnabled, "samples": samples, "events": events]
        }

        /// Terminal recognizer callbacks are short-lived; retain their real UIKit states, not an inferred cancel.
        @objc private func observeHold(_ recognizer: UIGestureRecognizer) {
            guard let choice = holds.object(forKey: recognizer),
                  [.began, .ended, .cancelled, .failed].contains(recognizer.state)
            else { return }
            let atMs = Date().timeIntervalSince1970 * 1000
            // An independently interrupted Simulator journey can distinguish a real UIKit cancellation from an invalid release.
            print("OROT_WIDGET_NATIVE_GESTURE choice=\(choice) state=\(recognizer.state.rawValue) atMs=\(atMs)")
            events.append(["atMs": atMs, "choice": choice as String, "state": recognizer.state.rawValue])
            if events.count > 32 {
                events.removeFirst(events.count - 32)
            }
            guard recognizer.state == .began, UserDefaults.standard.string(forKey: "OROT_TEST_OVERVIEW_WIDGET_CANCEL_HOLD") == "YES" else { return }
            // XCUITest cannot interrupt its own touch. Disabling an active recognizer makes UIKit itself cancel it.
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak recognizer] in
                guard let recognizer, recognizer.state == .began || recognizer.state == .changed else { return }
                recognizer.isEnabled = false
                recognizer.isEnabled = true
            }
        }

        private func visibleFrame(of view: UIView, in window: UIWindow) -> CGRect {
            var frame = view.convert(view.bounds, to: window).intersection(window.bounds)
            var ancestor = view.superview
            guard !view.isHidden, view.alpha > 0.01 else { return .zero }
            while let parent = ancestor {
                guard !parent.isHidden, parent.alpha > 0.01 else { return .zero }
                if parent.clipsToBounds {
                    frame = frame.intersection(parent.convert(parent.bounds, to: window))
                }
                ancestor = parent.superview
            }
            return frame.isNull ? .zero : frame
        }

        /// UIKit's layer order and sibling order establish the preview is behind the single moving card.
        private func paintsAbove(_ lift: UIView, _ marker: UIView) -> Bool {
            guard let parent = lift.superview, marker.superview === parent,
                  let liftIndex = parent.subviews.firstIndex(where: { $0 === lift }),
                  let markerIndex = parent.subviews.firstIndex(where: { $0 === marker })
            else { return false }
            return lift.layer.zPosition > marker.layer.zPosition ||
                (lift.layer.zPosition == marker.layer.zPosition && liftIndex > markerIndex)
        }
    }
#endif
