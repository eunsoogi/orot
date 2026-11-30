#if OROT_TESTS
    import React
    import UIKit

    /// Samples the real window only while the identified native scroll view is being dragged.
    final class HealthScrollCapture: NSObject {
        static let shared = HealthScrollCapture()
        private var link: CADisplayLink?
        private weak var window: UIWindow?
        private weak var scroll: UIScrollView?
        private var records: [[String: Any]] = []
        private var directory: URL?

        private func descendants(_ view: UIView) -> [UIView] {
            [view] + view.subviews.flatMap { descendants($0) }
        }

        func start() throws {
            guard UserDefaults.standard.string(forKey: "OROT_TEST_SCENARIO") == "settings-scroll-indicator",
                  let window = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).flatMap(\.windows).first(where: \.isKeyWindow),
                  let owner = descendants(window).first(where: { $0.accessibilityIdentifier == "health-data-scroll" }),
                  let scroll = (descendants(owner).compactMap { $0 as? UIScrollView }.first ?? owner as? UIScrollView)
            else { throw NSError(domain: "HealthScrollCapture", code: 1) }
            // Bounce is not overflow: refuse to arm unless this actual owner can scroll.
            guard scroll.isScrollEnabled, scroll.contentSize.height > scroll.bounds.height + 1 else {
                throw NSError(domain: "HealthScrollCapture", code: 3)
            }
            let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("health-scroll-" + UUID().uuidString)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            self.window = window; self.scroll = scroll; self.directory = directory; records = []
            link?.invalidate()
            let link = CADisplayLink(target: self, selector: #selector(sample))
            link.preferredFramesPerSecond = 12
            link.add(to: .main, forMode: .common)
            self.link = link
        }

        @objc private func sample() {
            guard let window, let scroll, let directory, scroll.isDragging, records.count < 48 else { return }
            let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
            let image = renderer.image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: false) }
            let filename = String(format: "frame-%03d.png", records.count)
            guard let data = image.pngData(), (try? data.write(to: directory.appendingPathComponent(filename))) != nil else { return }
            records.append(["file": filename, "time": Date().timeIntervalSince1970,
                            "offsetY": scroll.contentOffset.y, "contentHeight": scroll.contentSize.height,
                            "viewportHeight": scroll.bounds.height, "windowWidth": window.bounds.width,
                            "windowHeight": window.bounds.height, "scale": window.screen.scale,
                            // Keep the app window and the scroll owner separate so an inherited trait can be checked.
                            "windowStyle": window.traitCollection.userInterfaceStyle.rawValue,
                            "scrollStyle": scroll.traitCollection.userInterfaceStyle.rawValue,
                            "windowOverrideStyle": window.overrideUserInterfaceStyle.rawValue])
        }

        func stop() throws -> String {
            link?.invalidate(); link = nil
            guard let directory else { throw NSError(domain: "HealthScrollCapture", code: 2) }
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
        /// This opt-in witness records only the synthetic Health Data test route.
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
