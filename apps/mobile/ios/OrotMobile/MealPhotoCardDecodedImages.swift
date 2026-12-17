import Foundation

#if canImport(React) && canImport(UIKit)
    import React
    import UIKit

    /// One card rendition, never a clean file, detail image, or export. The duration of
    /// the protected store lookup is separate from the lifetime of a displayed image.
    final class MealPhotoCardDecodedImages {
        static let shared = MealPhotoCardDecodedImages()
        private var cache = MealPhotoCardPixelCache<UIImage>()
        private let lock = NSLock()
        private let queue = DispatchQueue(label: "orot.meal-photo.card-decode", qos: .userInitiated)

        private init() {
            _ = NotificationCenter.default.addObserver(
                forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil,
            ) { [weak self] _ in self?.trim() }
        }

        private func trim() {
            lock.withLock { cache.trim() }
        }

        func invalidate() {
            lock.withLock { cache.retireAll() }
        }

        func mutateFiles(_ change: MealPhotoCardReadAuthority.Change, _ work: () throws -> Void) rethrows {
            let token = lock.withLock { cache.beginMutation(change) }
            defer { lock.withLock { cache.endMutation(token) } }
            try work()
        }

        enum Result { case decoded(UIImage?), retired }
        @discardableResult
        func read(
            id rawID: String, stamp: String, scope: String, permitsDiskDecode: Bool,
            current: @escaping () -> Bool, assign: @escaping (UIImage?) -> Void,
            result: @escaping (Result) -> Void,
        ) -> Bool {
            dispatchPrecondition(condition: .onQueue(.main))
            let store = MealPhotoFileStore()
            guard let id = try? store.normalizedIdentifier(rawID), id == rawID,
                  !stamp.isEmpty, stamp.utf8.count <= MealPhotoFileStore.maxStampKeyBytes,
                  !scope.isEmpty, scope.utf8.count <= 128
            else {
                if permitsDiskDecode {
                    assign(nil); result(.decoded(nil))
                }
                return false
            }
            guard Self.available, current() else { return false }
            let admission = lock.withLock {
                cache.admit(
                    id: id, rendition: MealPhotoCardPixels.rendition,
                    stamp: stamp, scope: scope, permitsDiskDecode: permitsDiskDecode,
                    assign: assign,
                )
            }
            switch admission {
            case let .warmed(image):
                result(.decoded(image))
                return false
            case .cacheMiss:
                result(.retired)
                return false
            case let .decode(ticket):
                enqueue(ticket, id: id, stamp: stamp, scope: scope, current: current, assign: assign, result: result) {
                    MealPhotoCardPixels.decode(store: store, id: id, stamp: stamp).map { pixels, cost in
                        (UIImage(cgImage: pixels), cost)
                    }
                }
                return true
            }
        }

        private static var available: Bool {
            UIApplication.shared.isProtectedDataAvailable && UIApplication.shared.applicationState == .active
        }

        private func enqueue(
            _ ticket: UUID, id: String, stamp: String, scope: String, current: @escaping () -> Bool,
            assign: @escaping (UIImage?) -> Void, result: @escaping (Result) -> Void, decode: @escaping () -> (UIImage, Int)?,
        ) {
            queue.async { [self] in
                let before = lock.withLock { cache.prepare(ticket) }
                let output = before != nil ? autoreleasepool(invoking: decode) : nil
                DispatchQueue.main.async { [self] in
                    guard current(), Self.available else {
                        lock.withLock { cache.finish(ticket) }
                        result(.retired)
                        return
                    }
                    let after = lock.withLock {
                        cache.settle(
                            ticket, pressure: before, id: id, rendition: MealPhotoCardPixels.rendition,
                            stamp: stamp, scope: scope, output: output, assign: assign,
                        )
                    }
                    if after == .retry {
                        enqueue(ticket, id: id, stamp: stamp, scope: scope, current: current, assign: assign, result: result, decode: decode)
                    } else {
                        result(after == .current ? .decoded(output?.0) : .retired)
                    }
                }
            }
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
                let fields = ["id", "stamp", "scope"]
                let replaced = fields.contains { request?[$0] as? String != oldValue?[$0] as? String }
                if replaced || image == nil {
                    generation &+= 1
                    inFlight = nil
                }
                if replaced {
                    image = nil
                }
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
            guard window != nil, image == nil, inFlight == nil, let requested = request,
                  let id = requested["id"] as? String, let stamp = requested["stamp"] as? String,
                  let scope = requested["scope"] as? String else { return }
            let expected = generation
            let queued = MealPhotoCardDecodedImages.shared.read(
                id: id, stamp: stamp, scope: scope,
                permitsDiskDecode: (requested["decodePolicy"] as? String) == "measured",
                current: { [weak self] in self?.generation == expected && self?.request == requested },
                assign: { [weak self] in self?.image = $0 },
            ) { [weak self] outcome in
                guard let self, generation == expected, request == requested else { return }
                inFlight = nil
                guard case let .decoded(decoded) = outcome else { return }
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
