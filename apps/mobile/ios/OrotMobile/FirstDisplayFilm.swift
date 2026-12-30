#if OROT_TESTS
    import React_RCTAppDelegate
    import UIKit

    /// Films the window from the first frame without the splash: one picture at every refresh of the display and one after
    /// every React update, so a slow Mac misses no state that was drawn. Each picture is compared with the settled one.
    @MainActor
    final class FirstDisplayFilm: NSObject {
        struct Change: Codable {
            let ms: Double
            let pixels: Int
            /// Around every changed pixel, in points of the window.
            let x, y, width, height: Int
        }

        struct Report: Codable {
            var pictures = 0
            var longestGapMs = 0.0
            var splashReturns = 0
            var changes: [Change] = []
            var widgets: [String] = []
            var showsEnd = false
            /// The app's own start record, in milliseconds since the process started.
            var momentsMs: [String: Double] = [:]
            /// The first and the last picture and the ones that differ, as PNG files.
            var files: [String] = []
        }

        private struct Picture {
            let ms: Double
            let pixels: [UInt8]
        }

        /// Every outside read ends or gives up within ten seconds.
        private static let seconds = 12.0
        /// A person could tell these apart. Antialiased edges may differ by a few pixels while nothing moved.
        private static let difference = 24, noise = 24
        private static var current: FirstDisplayFilm?

        private let window: UIWindow
        private let position: Int
        private var mounts: AnyObject?
        private var link: CADisplayLink?
        private var pictures: [Picture] = []
        private var report = Report()
        private var sawSplash = false
        private var last = 0.0

        /// The ordinary window, filmed on request. The argument is the part of the page, in half screens from the top.
        static func window(in scene: UIWindowScene, factory: RCTReactNativeFactory) -> UIWindow {
            let window = UIWindow(windowScene: scene)
            if let value = UserDefaults.standard.string(forKey: "OROT_TEST_FIRST_DISPLAY"), let position = Int(value) {
                // After this scene has started React, and before anything is drawn.
                DispatchQueue.main.async {
                    current = FirstDisplayFilm(window: window, position: position, factory: factory)
                }
            }
            return window
        }

        private init(window: UIWindow, position: Int, factory: RCTReactNativeFactory) {
            self.window = window
            self.position = position
            super.init()
            mounts = OrotObserveColdOverviewMounts(factory) { [weak self] in
                MainActor.assumeIsolated {
                    // React has placed the views; hand them to the display before the picture is taken.
                    CATransaction.flush()
                    self?.follow()
                }
            }
            let link = CADisplayLink(target: self, selector: #selector(follow))
            link.add(to: .main, forMode: .common)
            self.link = link
        }

        @objc private func follow() {
            guard link != nil else { return }
            let now = ColdOverviewLaunch.milliseconds()
            let splash = ColdOverviewDrawing.find(ColdOverviewDrawing.splash, in: window, skipping: ColdOverviewDrawing.coveredScene)
            guard splash == nil else {
                report.splashReturns += pictures.isEmpty ? 0 : 1
                (sawSplash, pictures) = (true, [])
                return scroll()
            }
            guard sawSplash else { return }
            if let first = pictures.first {
                report.longestGapMs = max(report.longestGapMs, now - last)
                if now - first.ms > Self.seconds * 1000 {
                    return finish()
                }
            }
            last = now
            report.pictures += 1
            let pixels = draw()
            if pictures.last?.pixels != pixels {
                pictures.append(Picture(ms: now, pixels: pixels))
            }
        }

        /// Only under the splash, so the first display already stands at this part of the page.
        private func scroll() {
            guard position > 0, let page, page.contentSize.height > page.bounds.height else { return }
            let end = page.contentSize.height + page.adjustedContentInset.bottom - page.bounds.height
            page.contentOffset.y = min(CGFloat(position) * page.bounds.height / 2, end)
        }

        private var page: UIScrollView? {
            var view = ColdOverviewDrawing.find(ColdOverviewDrawing.screen, in: window)
            while let current = view, !(current is UIScrollView) {
                view = current.superview
            }
            return view as? UIScrollView
        }

        private var size: (width: Int, height: Int) {
            (Int(window.bounds.width), Int(window.bounds.height))
        }

        /// One pixel per point.
        private func context(_ pixels: UnsafeMutableRawPointer) -> CGContext? {
            CGContext(
                data: pixels, width: size.width, height: size.height, bitsPerComponent: 8, bytesPerRow: size.width * 4,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue,
            )
        }

        private func draw() -> [UInt8] {
            var pixels = [UInt8](repeating: 0, count: size.width * size.height * 4)
            pixels.withUnsafeMutableBytes { bytes in
                guard let context = context(bytes.baseAddress!) else { return }
                context.translateBy(x: 0, y: CGFloat(size.height))
                context.scaleBy(x: 1, y: -1)
                UIGraphicsPushContext(context)
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
                UIGraphicsPopContext()
            }
            return pixels
        }

        private func change(_ picture: Picture, _ settled: Picture) -> Change? {
            var (count, left, right, top, bottom) = (0, Int.max, 0, Int.max, 0)
            for index in stride(from: 0, to: settled.pixels.count, by: 4)
                where (index ..< index + 3).contains(where: { abs(Int(picture.pixels[$0]) - Int(settled.pixels[$0])) > Self.difference })
            {
                let (y, x) = (index / 4).quotientAndRemainder(dividingBy: size.width)
                (count, left, right, top, bottom) = (count + 1, min(left, x), max(right, x), min(top, y), max(bottom, y))
            }
            guard count > Self.noise else { return nil }
            return Change(ms: picture.ms, pixels: count, x: left, y: top, width: right - left + 1, height: bottom - top + 1)
        }

        private func finish() {
            link?.invalidate()
            (link, mounts) = (nil, nil)
            guard let first = pictures.first, let settled = pictures.last else { return }
            let changed = pictures.compactMap { picture in change(picture, settled).map { (picture, $0) } }
            report.changes = changed.map(\.1)
            report.files = ([first, settled] + changed.prefix(12).map(\.0)).compactMap(save)
            if let screen = ColdOverviewDrawing.find(ColdOverviewDrawing.screen, in: window) {
                report.widgets = ColdOverviewDrawing.read(screen).keys.map(\.rawValue).sorted()
            }
            if let page {
                report.showsEnd = page.contentOffset.y + page.bounds.height + 1 >= page.contentSize.height + page.adjustedContentInset.bottom
            }
            if let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
               let start = ColdOverviewHistory(applicationSupport: support).read().starts.last
            {
                report.momentsMs = Dictionary(uniqueKeysWithValues: start.momentsMs.map { ($0.key.rawValue, $0.value) })
            }
            let label = UILabel(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
            label.accessibilityIdentifier = "first-display-film"
            label.accessibilityLabel = (try? JSONEncoder().encode(report)).flatMap { String(data: $0, encoding: .utf8) }
            label.isAccessibilityElement = true
            window.addSubview(label)
        }

        private func save(_ picture: Picture) -> String? {
            var pixels = picture.pixels
            let image = pixels.withUnsafeMutableBytes { context($0.baseAddress!)?.makeImage() }
            let file = FileManager.default.temporaryDirectory
                .appendingPathComponent(String(format: "first-display-%d-%.0f.png", position, picture.ms))
            guard let image, (try? UIImage(cgImage: image).pngData()?.write(to: file)) != nil else { return nil }
            return file.path
        }
    }
#endif
