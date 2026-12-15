import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Output of one meal photo import. Only freshly rendered pixels leave the
/// processor: the original container, its location data, and device metadata are
/// never copied into `display` or `thumbnail`.
struct MealPhotoProcessingResult: Equatable {
    let display: Data
    let thumbnail: Data
    let width: Int
    let height: Int
    /// `sha256:` plus the lowercase hex digest of the original file bytes, the
    /// primary duplicate key. It identifies identical files, not identical scenes.
    let contentHash: String
    /// EXIF `DateTimeOriginal` as a wall-clock `yyyy-MM-ddTHH:mm:ss`, or nil.
    let capturedLocalDateTime: String?
    /// EXIF `OffsetTimeOriginal` in minutes east of UTC, or nil when absent or malformed.
    let capturedOffsetMinutes: Int?
}

/// Converts one picked or captured still image into stored meal photo files.
///
/// Accepts a single JPEG, HEIC/HEIF, or PNG image up to 20 MB; videos, RAW,
/// animations, and other containers are rejected. The display copy has its longest
/// edge at most 2048 px and the thumbnail at most 512 px, both with orientation baked
/// in. Only the capture time fields are read from metadata; GPS is never read. The
/// processor does not judge future or missing times or choose a time zone; the
/// TypeScript record layer applies those rules.
enum MealPhotoProcessor {
    static let maxSourceBytes = 20 * 1024 * 1024
    static let displayLongestEdge = 2048
    static let thumbnailLongestEdge = 512
    /// Bounded worker cap for day-photo classification preview preparation.
    static let dayPreviewConcurrency = 4
    private static let maxSourcePixels = 80_000_000
    private static let acceptedTypes: Set<String> = [
        UTType.jpeg.identifier, UTType.png.identifier, UTType.heic.identifier, UTType.heif.identifier,
    ]

    enum Failure: Error, Equatable {
        case unsupportedImage
        case tooLarge
    }

    private static func checkedSource(_ original: Data) throws -> (CGImageSource, [CFString: Any]) {
        guard !original.isEmpty else { throw Failure.unsupportedImage }
        guard original.count <= maxSourceBytes else { throw Failure.tooLarge }
        guard let source = CGImageSourceCreateWithData(original as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(source) == 1,
              let type = CGImageSourceGetType(source) as String?, acceptedTypes.contains(type),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int, width > 0,
              let height = properties[kCGImagePropertyPixelHeight] as? Int, height > 0,
              width <= maxSourcePixels / height
        else { throw Failure.unsupportedImage }
        return (source, properties)
    }

    /// Scanning up to 300 assets must not decode a full display image for each.
    static func classificationThumbnail(_ original: Data) throws -> Data {
        let (source, _) = try checkedSource(original)
        return try render(source, longestEdge: thumbnailLongestEdge, quality: 0.8).data
    }

    /// Runs preview transforms with bounded concurrency, preserving input order and
    /// stopping before taking new items once `isCancelled()` returns true.
    static func prepareBounded<Input, Output>(
        _ items: [Input],
        maxConcurrency: Int = dayPreviewConcurrency,
        isCancelled: @escaping () -> Bool = { false },
        transform: @escaping (Input) -> Output?,
    ) -> [Output] {
        guard !items.isEmpty, !isCancelled() else { return [] }
        let workerCount = max(1, min(maxConcurrency, items.count))
        let lock = NSLock()
        var nextIndex = 0
        var outputs = [Output?](repeating: nil, count: items.count)
        DispatchQueue.concurrentPerform(iterations: workerCount) { _ in
            while true {
                if isCancelled() {
                    return
                }
                lock.lock()
                let index = nextIndex
                if index >= items.count {
                    lock.unlock()
                    return
                }
                nextIndex += 1
                lock.unlock()
                if let result = transform(items[index]) {
                    lock.lock()
                    outputs[index] = result
                    lock.unlock()
                }
            }
        }
        return isCancelled() ? [] : outputs.compactMap(\.self)
    }

    static func process(_ original: Data) throws -> MealPhotoProcessingResult {
        let (source, properties) = try checkedSource(original)
        let display = try render(source, longestEdge: displayLongestEdge, quality: 0.85)
        let thumbnail = try render(source, longestEdge: thumbnailLongestEdge, quality: 0.8)
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        return MealPhotoProcessingResult(
            display: display.data,
            thumbnail: thumbnail.data,
            width: display.width,
            height: display.height,
            contentHash: contentHash(original),
            capturedLocalDateTime: parseCaptureDateTime(exif?[kCGImagePropertyExifDateTimeOriginal]),
            capturedOffsetMinutes: parseOffsetMinutes(exif?[kCGImagePropertyExifOffsetTimeOriginal]),
        )
    }

    /// Cloud previews have no original bytes yet. Bind registration to this Photos revision,
    /// never to a digest of a resized JPEG. Import still hashes the downloaded original.
    static func cloudRevision(id: String, created: Date, modified: Date?) -> String? {
        guard let modified else { return nil }
        let identity = "\(id)|\(created.timeIntervalSince1970.bitPattern)|\(modified.timeIntervalSince1970.bitPattern)"
        return "cloud:" + contentHash(Data(identity.utf8))
    }

    static func contentHash(_ original: Data) -> String {
        "sha256:" + SHA256.hash(data: original).map { String(format: "%02x", $0) }.joined()
    }

    /// Strict `yyyy:MM:dd HH:mm:ss`. Impossible calendar values (for example
    /// February 30) are rejected by a round trip through a non-lenient formatter.
    static func parseCaptureDateTime(_ value: Any?) -> String? {
        guard let text = value as? String,
              text.range(of: #"^[0-9]{4}:[0-9]{2}:[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$"#, options: .regularExpression) != nil
        else { return nil }
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.calendar = Calendar(identifier: .gregorian)
        parser.timeZone = TimeZone(identifier: "UTC")
        parser.isLenient = false
        parser.dateFormat = "yyyy:MM:dd HH:mm:ss"
        guard let date = parser.date(from: text), parser.string(from: date) == text else { return nil }
        parser.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        return parser.string(from: date)
    }

    /// Strict `±HH:MM` within the real-world range -12:00...+14:00.
    static func parseOffsetMinutes(_ value: Any?) -> Int? {
        guard let text = value as? String,
              text.range(of: #"^[+-][0-9]{2}:[0-9]{2}$"#, options: .regularExpression) != nil,
              let hours = Int(text.dropFirst().prefix(2)), let minutes = Int(text.suffix(2)), minutes < 60
        else { return nil }
        let total = (text.hasPrefix("-") ? -1 : 1) * (hours * 60 + minutes)
        return (-720 ... 840).contains(total) ? total : nil
    }

    /// Adds the transformed CGImage alone. Source properties are never passed to the
    /// destination, so GPS, device, time, and embedded thumbnails cannot carry over.
    private static func render(_ source: CGImageSource, longestEdge: Int, quality: Double) throws -> (data: Data, width: Int, height: Int) {
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: longestEdge,
        ] as CFDictionary),
            image.width <= longestEdge, image.height <= longestEdge
        else { throw Failure.unsupportedImage }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw Failure.unsupportedImage }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination), output.length > 0 else { throw Failure.unsupportedImage }
        return (output as Data, image.width, image.height)
    }
}
