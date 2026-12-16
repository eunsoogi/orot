import Foundation

/// The cost of retained decoded pixels, excluding the views that still display their
/// own image. Visible views retain an independent strong reference on eviction.
private let mealPhotoRetainedDecodedBytes = 32 * 1024 * 1024

struct MealPhotoDecodedLRU<Value> {
    private let limit: Int
    private var entries: [(key: String, value: Value, bytes: Int)] = []
    private(set) var retainedBytes = 0

    init(limit: Int = mealPhotoRetainedDecodedBytes) {
        self.limit = max(0, limit)
    }

    mutating func value(for key: String) -> Value? {
        guard let index = entries.firstIndex(where: { $0.key == key }) else { return nil }
        let found = entries.remove(at: index)
        entries.append(found)
        return found.value
    }

    mutating func put(_ value: Value, key: String, bytes: Int) {
        if let index = entries.firstIndex(where: { $0.key == key }) {
            retainedBytes -= entries.remove(at: index).bytes
        }
        guard bytes > 0, bytes <= limit else { return }
        while retainedBytes > limit - bytes, !entries.isEmpty {
            retainedBytes -= entries.removeFirst().bytes
        }
        entries.append((key, value, bytes))
        retainedBytes += bytes
    }

    mutating func clear() {
        entries.removeAll()
        retainedBytes = 0
    }
}

#if canImport(React) && canImport(UIKit)
    import ImageIO
    import React
    import UIKit

    /// One card rendition, never a clean file, detail image, or export. The duration of
    /// the protected store lookup is separate from the lifetime of a displayed image.
    final class MealPhotoCardDecodedImages {
        static let shared = MealPhotoCardDecodedImages()
        private var cache = MealPhotoDecodedLRU<UIImage>()
        private let lock = NSLock()
        private var revocation: UInt64 = 0
        private var pressure: UInt64 = 0
        private let queue = DispatchQueue(label: "orot.meal-photo.card-decode", qos: .userInitiated)

        private init() {
            _ = NotificationCenter.default.addObserver(
                forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil,
            ) { [weak self] _ in self?.trim() }
        }

        private func trim() {
            lock.withLock {
                pressure &+= 1
                cache.clear()
            }
        }

        func invalidate() {
            lock.withLock {
                revocation &+= 1
                cache.clear()
            }
        }

        @discardableResult
        func read(
            id rawID: String,
            stamp: String,
            scope: String,
            result: @escaping (UIImage?) -> Void,
        ) -> Bool {
            dispatchPrecondition(condition: .onQueue(.main))
            let store = MealPhotoFileStore()
            guard let id = try? store.normalizedIdentifier(rawID), id == rawID,
                  !stamp.isEmpty, stamp.utf8.count <= MealPhotoFileStore.maxStampKeyBytes,
                  !scope.isEmpty, scope.utf8.count <= 128
            else { result(nil); return false }
            // This is the single 3x card rendition; a future rendition change must
            // change this tag along with the native downsample format.
            let key = "\(scope)|\(id)|card-1320x990-v1|\(stamp)"
            // A visible view already owns its UIImage. A different view must
            // still pass active/protected admission before receiving any cached pixels.
            guard UIApplication.shared.isProtectedDataAvailable, UIApplication.shared.applicationState == .active
            else { return false }
            let hit = lock.withLock { (cache.value(for: key), revocation, pressure) }
            if let image = hit.0 {
                result(image); return false
            }
            queue.async { [self] in
                guard lock.withLock({ hit.1 == revocation }) else { return }
                let decoded = autoreleasepool { Self.decode(store: store, id: id, stamp: stamp) }
                DispatchQueue.main.async { [self] in
                    guard UIApplication.shared.isProtectedDataAvailable,
                          UIApplication.shared.applicationState == .active else { return }
                    let stillCurrent = lock.withLock {
                        guard hit.1 == revocation else { return false }
                        if hit.2 == pressure, let (image, bytes) = decoded {
                            cache.put(image, key: key, bytes: bytes)
                        }
                        return true
                    }
                    if stillCurrent {
                        result(decoded?.0)
                    }
                }
            }
            return true
        }

        private static func decode(store: MealPhotoFileStore, id: String, stamp: String) -> (UIImage, Int)? {
            guard (try? store.existingFileURL(id, .display)) != nil,
                  let url = try? store.freshStampedFileURL(id, key: stamp, variant: .cardStamp),
                  let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let pixels = CGImageSourceCreateImageAtIndex(source, 0, [
                      kCGImageSourceShouldCacheImmediately: true,
                      kCGImageSourceShouldCache: true,
                  ] as CFDictionary),
                  // The file can move or its xattr can change while ImageIO is reading.
                  (try? store.freshStampedFileURL(id, key: stamp, variant: .cardStamp)) == url
            else { return nil }
            let (cost, overflow) = pixels.bytesPerRow.multipliedReportingOverflow(by: pixels.height)
            guard !overflow, cost > 0 else { return nil }
            return (UIImage(cgImage: pixels), cost)
        }
    }

    @objc(MealPhotoCardImageManager)
    final class MealPhotoCardImageManager: RCTViewManager {
        override static func requiresMainQueueSetup() -> Bool {
            true
        }

        override func view() -> UIView! {
            MealPhotoCardImageView(frame: .zero)
        }
    }

    @objc final class MealPhotoCardImageView: UIImageView {
        @objc var onDecodeReady: RCTDirectEventBlock?
        @objc var onDecodeFailure: RCTDirectEventBlock?
        private var generation = 0
        private var inFlight: Int?
        @objc var request: NSDictionary? {
            didSet {
                if request == oldValue {
                    return
                }
                generation &+= 1
                inFlight = nil
                image = nil
                loadIfNeeded()
            }
        }

        override init(frame: CGRect) {
            super.init(frame: frame)
            contentMode = .scaleAspectFill
            clipsToBounds = true
            accessibilityIgnoresInvertColors = true
            NotificationCenter.default.addObserver(self, selector: #selector(resumeDecode),
                                                   name: UIApplication.didBecomeActiveNotification, object: nil)
            NotificationCenter.default.addObserver(self, selector: #selector(resumeDecode),
                                                   name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
        }

        required init?(coder _: NSCoder) {
            nil
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            loadIfNeeded()
        }

        @objc private func resumeDecode() {
            guard image == nil else { return }
            generation &+= 1
            inFlight = nil
            loadIfNeeded()
        }

        private func loadIfNeeded() {
            guard image == nil, inFlight == nil, let requested = request,
                  let id = requested["id"] as? String, let stamp = requested["stamp"] as? String,
                  let scope = requested["scope"] as? String else { return }
            let expected = generation
            let queued = MealPhotoCardDecodedImages.shared.read(id: id, stamp: stamp, scope: scope) { [weak self] decoded in
                guard let self, generation == expected, request == requested else { return }
                inFlight = nil
                image = decoded
                DispatchQueue.main.async { [weak self] in
                    guard let self, generation == expected else { return }
                    if decoded == nil {
                        onDecodeFailure?([:])
                    } else {
                        onDecodeReady?([:])
                    }
                }
            }
            if queued {
                inFlight = expected
            }
        }
    }
#endif

#if canImport(React) && canImport(UIKit)
    public extension MealPhotoModule {
        @objc func invalidateCardDecodes() {
            MealPhotoCardDecodedImages.shared.invalidate()
        }
    }
#endif
