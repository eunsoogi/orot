import Foundation

/// Shared card-pixel ownership. Call only while the UI adapter's lock is held.
/// A UIKit view may keep its assigned image even after a cache trim.
struct MealPhotoCardPixelCache<Value> {
    enum Admission {
        case warmed(Value)
        case cacheMiss
        case decode(UUID)
    }

    private var pixels: MealPhotoDecodedLRU<Value>
    private var authority = MealPhotoCardReadAuthority()
    private var pressure: UInt64 = 0

    init(limit: Int? = nil) {
        pixels = limit.map { MealPhotoDecodedLRU<Value>(limit: $0) } ?? MealPhotoDecodedLRU<Value>()
    }

    var retainedBytes: Int {
        pixels.retainedBytes
    }

    mutating func admit(
        id: String,
        rendition: String,
        stamp: String,
        scope: String,
        permitsDiskDecode: Bool,
        assign: (Value?) -> Void,
    ) -> Admission {
        guard authority.admits(id) else { return .cacheMiss }
        let key = Self.key(id: id, rendition: rendition, stamp: stamp, scope: scope)
        if let hit = pixels.value(for: key) {
            assign(hit)
            return .warmed(hit)
        }
        return permitsDiskDecode ? .decode(authority.start(id)) : .cacheMiss
    }

    mutating func prepare(_ ticket: UUID) -> UInt64? {
        authority.prepare(ticket) ? pressure : nil
    }

    mutating func finish(_ ticket: UUID) {
        authority.finish(ticket)
    }

    /// End the ticket and assign while holding the same lock as a source mutation.
    /// A pressure change prevents re-insertion, not an admitted visible assignment.
    mutating func settle(
        _ ticket: UUID,
        pressure prepared: UInt64?,
        id: String,
        rendition: String,
        stamp: String,
        scope: String,
        output: (Value, Int)?,
        assign: (Value?) -> Void,
    ) -> MealPhotoCardReadAuthority.Check {
        let check = authority.check(ticket)
        if check != .retry {
            authority.finish(ticket)
        }
        guard check == .current, let prepared else { return check == .retry ? .retry : .retired }
        if pressure == prepared, let (image, bytes) = output {
            let key = Self.key(id: id, rendition: rendition, stamp: stamp, scope: scope)
            pixels.put(image, key: key, bytes: bytes, sourceID: id)
        }
        assign(output?.0)
        return .current
    }

    mutating func trim() {
        pressure &+= 1
        pixels.clear()
    }

    mutating func retireAll() {
        authority.retireAll()
        pixels.clear()
    }

    mutating func beginMutation(_ change: MealPhotoCardReadAuthority.Change) -> UUID {
        pixels.removeSources(affected: change.affects)
        return authority.begin(change)
    }

    mutating func endMutation(_ token: UUID) {
        authority.end(token)
    }

    private static func key(id: String, rendition: String, stamp: String, scope: String) -> String {
        "\(scope)|\(id)|\(rendition)|\(stamp)"
    }
}

#if canImport(CoreGraphics) && canImport(ImageIO)
    import CoreGraphics
    import ImageIO

    /// The shipping card-only ImageIO decoder, independent of UIKit or React.
    /// Exact source/stamp proof brackets the image read.
    enum MealPhotoCardPixels {
        static let rendition = "card-1320x990-v1"

        static func decode(
            store: MealPhotoFileStore,
            id: String,
            stamp: String,
        ) -> (CGImage, Int)? {
            guard (try? store.existingFileURL(id, .display)) != nil,
                  let url = try? store.freshStampedFileURL(id, key: stamp, variant: .cardStamp),
                  let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let pixels = CGImageSourceCreateImageAtIndex(source, 0, [
                      kCGImageSourceShouldCacheImmediately: true,
                      kCGImageSourceShouldCache: true,
                  ] as CFDictionary),
                  (try? store.freshStampedFileURL(id, key: stamp, variant: .cardStamp)) == url
            else { return nil }
            let (cost, overflow) = pixels.bytesPerRow.multipliedReportingOverflow(by: pixels.height)
            guard !overflow, cost > 0 else { return nil }
            return (pixels, cost)
        }
    }
#endif
