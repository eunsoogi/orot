#if OROT_TESTS
    import React
    import UIKit

    /// Samples the real window only while the identified native scroll view is being dragged.
    final class HealthScrollCapture: NSObject {
        static let shared = HealthScrollCapture()
        private var link: CADisplayLink?
        private weak var window: UIWindow?
        private weak var scroll: UIScrollView?
        private weak var scene: UIWindowScene?
        private var geometry: Geometry?
        private var lostOwner = false

        private struct Geometry: Equatable {
            let bounds: CGRect
            let orientation: Int
            let scale: CGFloat
        }

        private func signature(_ window: UIWindow, _ scene: UIWindowScene) -> Geometry? {
            guard #available(iOS 16.0, *) else { return nil }
            return Geometry(bounds: window.bounds, orientation: scene.effectiveGeometry.interfaceOrientation.rawValue, scale: scene.screen.scale)
        }

        private var records: [[String: Any]] = []
        private var directory: URL?

        private func descendants(_ view: UIView) -> [UIView] {
            [view] + view.subviews.flatMap { descendants($0) }
        }

        func start() throws {
            guard self.directory == nil else { throw NSError(domain: "HealthScrollCapture", code: 4) }
            let defaults = UserDefaults.standard
            let ownerID: String
            switch defaults.string(forKey: "OROT_TEST_SCENARIO") {
            case "settings-scroll-indicator":
                ownerID = "settings-permissions-and-sync-scroll"
            case "paged-records" where defaults.string(forKey: "OROT_TEST_HEALTH_LIBRARY_SCROLL") == "YES":
                ownerID = "health-records-scroll"
            default:
                throw NSError(domain: "HealthScrollCapture", code: 1)
            }
            // Each scene can have a key window. Bind the capture to the one containing the tagged scroll.
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
                .filter { $0.activationState == .foregroundActive }
                .flatMap(\.windows).filter { $0.isKeyWindow && !$0.isHidden }
            let owners: [(UIWindow, UIScrollView)] = windows.flatMap { window in
                descendants(window).filter { $0.accessibilityIdentifier == ownerID }.compactMap { owner in
                    descendants(owner).compactMap { $0 as? UIScrollView }.first.map { (window, $0) }
                }
            }
            guard owners.count == 1, let (window, scroll) = owners.first, let scene = window.windowScene else {
                throw NSError(domain: "HealthScrollCapture", code: 1)
            }
            guard let geometry = signature(window, scene) else {
                // The capture requires a genuine same-scene orientation receipt.
                throw NSError(domain: "HealthScrollCapture", code: 6)
            }
            // Bounce is not overflow: refuse to arm unless this actual owner can scroll.
            guard scroll.isScrollEnabled, scroll.contentSize.height > scroll.bounds.height + 1 else {
                throw NSError(domain: "HealthScrollCapture", code: 3)
            }
            let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("health-scroll-" + UUID().uuidString)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            self.window = window
            self.scroll = scroll
            self.directory = directory
            self.scene = scene
            self.geometry = geometry
            records = []
            lostOwner = false
            let link = CADisplayLink(target: self, selector: #selector(sample))
            link.preferredFramesPerSecond = 12
            link.add(to: .main, forMode: .common)
            self.link = link
        }

        @objc private func sample() {
            guard let directory, !lostOwner else { return }
            guard let (window, scene, scroll) = currentOwner() else {
                lostOwner = true
                return
            }
            guard let geometry, scroll.isDragging, records.count < 48 else { return }
            let screen = scene.screen
            let bounds = window.bounds
            let orientation = geometry.orientation
            let viewport = scroll.convert(scroll.bounds, to: window).intersection(bounds)
            let format = UIGraphicsImageRendererFormat.default()
            format.scale = screen.scale
            let renderer = UIGraphicsImageRenderer(bounds: bounds, format: format)
            var rendered = false
            let image = renderer.image { _ in rendered = window.drawHierarchy(in: bounds, afterScreenUpdates: false) }
            guard rendered, let pixels = image.cgImage else { return }
            let filename = String(format: "frame-%03d.png", records.count)
            guard let data = image.pngData(), (try? data.write(to: directory.appendingPathComponent(filename))) != nil else { return }
            records.append(["file": filename, "time": Date().timeIntervalSince1970,
                            "offsetY": scroll.contentOffset.y, "contentHeight": scroll.contentSize.height,
                            "viewportHeight": scroll.bounds.height, "windowWidth": bounds.width,
                            "windowHeight": bounds.height, "scale": image.scale,
                            // The drawable PNG scale may differ from the display's physical pixel scale.
                            "display": ["role": scene.session.role.rawValue, "orientation": orientation,
                                        "nativeWidth": screen.nativeBounds.width, "nativeHeight": screen.nativeBounds.height,
                                        "nativeScale": screen.nativeScale] as [String: Any],
                            "pixelWidth": pixels.width, "pixelHeight": pixels.height,
                            // These bounds share the PNG's source window; a separate AX snapshot can lag a reflow.
                            "viewport": ["x": viewport.minX, "y": viewport.minY, "width": viewport.width, "height": viewport.height],
                            // Keep the app window and the scroll owner separate so an inherited trait can be checked.
                            "windowStyle": window.traitCollection.userInterfaceStyle.rawValue,
                            "scrollStyle": scroll.traitCollection.userInterfaceStyle.rawValue,
                            "windowOverrideStyle": window.overrideUserInterfaceStyle.rawValue])
        }

        private func currentOwner() -> (UIWindow, UIWindowScene, UIScrollView)? {
            guard let window, let scene, let scroll, window.windowScene === scene,
                  scroll.window === window, window.isKeyWindow, !window.isHidden,
                  scene.activationState == .foregroundActive,
                  geometry == signature(window, scene)
            else { return nil }
            return (window, scene, scroll)
        }

        func stop() throws -> String {
            guard let directory else { throw NSError(domain: "HealthScrollCapture", code: 2) }
            link?.invalidate()
            link = nil
            defer {
                self.directory = nil
                window = nil
                scroll = nil
                scene = nil
                geometry = nil
                records = []
            }
            guard !lostOwner, currentOwner() != nil else { throw NSError(domain: "HealthScrollCapture", code: 5) }
            let data = try JSONSerialization.data(withJSONObject: records, options: [.prettyPrinted, .sortedKeys])
            try data.write(to: directory.appendingPathComponent("frames.json"))
            let offsets = records.compactMap { $0["offsetY"] as? CGFloat }
            let range = (offsets.max() ?? 0) - (offsets.min() ?? 0)
            let overflow = records.first.map { ($0["contentHeight"] as? CGFloat ?? 0) - ($0["viewportHeight"] as? CGFloat ?? 0) } ?? 0
            let dark = !records.isEmpty && records.allSatisfy {
                $0["windowStyle"] as? Int == UIUserInterfaceStyle.dark.rawValue &&
                    $0["scrollStyle"] as? Int == UIUserInterfaceStyle.dark.rawValue
            }
            return "frames=\(records.count);delta=\(range);overflow=\(overflow);appearance=\(dark ? "dark" : "unverified");directory=\(directory.lastPathComponent)"
        }
    }

    extension OrotTestControl {
        /// This witness records only the allowlisted native scroll owner in an opted-in synthetic route.
        @objc(startHealthScrollCapture:rejecter:)
        func startHealthScrollCapture(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
            DispatchQueue.main.async {
                do { try HealthScrollCapture.shared.start(); resolve("recording") }
                catch { reject("capture_start", error.localizedDescription, error) }
            }
        }

        @objc(stopHealthScrollCapture:rejecter:)
        func stopHealthScrollCapture(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
            DispatchQueue.main.async {
                do { try resolve(HealthScrollCapture.shared.stop()) }
                catch { reject("capture_stop", error.localizedDescription, error) }
            }
        }
    }
#endif
