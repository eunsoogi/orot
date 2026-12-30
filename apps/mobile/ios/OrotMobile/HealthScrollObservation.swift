#if OROT_TESTS
    import React
    import UIKit

    /// Samples geometry and appearance, never pixels, only while the identified native scroll view is being dragged.
    final class HealthScrollObservation: NSObject {
        static let shared = HealthScrollObservation()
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

        private struct Record {
            let offsetY: CGFloat
            let overflow: CGFloat
            let dark: Bool
        }

        private var records: [Record] = []

        private func descendants(_ view: UIView) -> [UIView] {
            [view] + view.subviews.flatMap { descendants($0) }
        }

        func start() throws {
            guard link == nil else { throw NSError(domain: "HealthScrollObservation", code: 4) }
            let defaults = UserDefaults.standard
            let ownerID: String
            switch defaults.string(forKey: "OROT_TEST_SCENARIO") {
            case "settings-scroll-indicator":
                ownerID = "settings-permissions-and-sync-scroll"
            case "paged-records" where defaults.string(forKey: "OROT_TEST_HEALTH_LIBRARY_SCROLL") == "YES":
                ownerID = "health-records-scroll"
            default:
                throw NSError(domain: "HealthScrollObservation", code: 1)
            }
            // Each scene can have a key window. Bind the samples to the one containing the tagged scroll.
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
                .filter { $0.activationState == .foregroundActive }
                .flatMap(\.windows).filter { $0.isKeyWindow && !$0.isHidden }
            let owners: [(UIWindow, UIScrollView)] = windows.flatMap { window in
                descendants(window).filter { $0.accessibilityIdentifier == ownerID }.compactMap { owner in
                    descendants(owner).compactMap { $0 as? UIScrollView }.first.map { (window, $0) }
                }
            }
            guard owners.count == 1, let (window, scroll) = owners.first, let scene = window.windowScene else {
                throw NSError(domain: "HealthScrollObservation", code: 1)
            }
            guard let geometry = signature(window, scene) else {
                // The observation requires a genuine same-scene orientation receipt.
                throw NSError(domain: "HealthScrollObservation", code: 6)
            }
            // Bounce is not overflow: refuse to arm unless this actual owner can scroll.
            guard scroll.isScrollEnabled, scroll.contentSize.height > scroll.bounds.height + 1 else {
                throw NSError(domain: "HealthScrollObservation", code: 3)
            }
            self.window = window
            self.scroll = scroll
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
            guard !lostOwner else { return }
            guard let (window, _, scroll) = currentOwner() else {
                lostOwner = true
                return
            }
            // The ceiling keeps a held drag bounded; the display link asks for 12 samples a second.
            guard scroll.isDragging, records.count < 48 else { return }
            records.append(Record(offsetY: scroll.contentOffset.y,
                                  overflow: scroll.contentSize.height - scroll.bounds.height,
                                  // Read the window and the scroll owner separately, so an inherited trait is checked too.
                                  dark: window.traitCollection.userInterfaceStyle == .dark &&
                                      scroll.traitCollection.userInterfaceStyle == .dark))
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
            guard let link else { throw NSError(domain: "HealthScrollObservation", code: 2) }
            link.invalidate()
            defer {
                self.link = nil
                window = nil
                scroll = nil
                scene = nil
                geometry = nil
                records = []
            }
            guard !lostOwner, currentOwner() != nil else { throw NSError(domain: "HealthScrollObservation", code: 5) }
            let offsets = records.map(\.offsetY)
            let range = (offsets.max() ?? 0) - (offsets.min() ?? 0)
            let dark = !records.isEmpty && records.allSatisfy(\.dark)
            return "samples=\(records.count);delta=\(range);overflow=\(records.first?.overflow ?? 0);appearance=\(dark ? "dark" : "unverified")"
        }
    }

    extension OrotTestControl {
        /// This witness samples only the allowlisted native scroll owner in an opted-in synthetic route.
        @objc(startHealthScrollSampling:rejecter:)
        func startHealthScrollSampling(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
            DispatchQueue.main.async {
                do { try HealthScrollObservation.shared.start(); resolve("sampling") }
                catch { reject("sampling_start", error.localizedDescription, error) }
            }
        }

        @objc(stopHealthScrollSampling:rejecter:)
        func stopHealthScrollSampling(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
            DispatchQueue.main.async {
                do { try resolve(HealthScrollObservation.shared.stop()) }
                catch { reject("sampling_stop", error.localizedDescription, error) }
            }
        }
    }
#endif
