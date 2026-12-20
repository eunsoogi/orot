import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers
#if canImport(UIKit)
    import UIKit
#else
    import AppKit
#endif

/// Renders each photo's captured local clock and date into a clean JPEG copy.
enum MealPhotoStamper {
    static let quality = 0.85
    static let maxTextLength = 80

    enum Failure: Error, Equatable {
        case unreadableImage
        case invalidText
        case renderFailed
    }

    /// Two native pixels targets are the measured largest card (440×330pt) at 3x.
    static let cardBounds = CGSize(width: 1320, height: 990)

    static func stamp(_ display: Data, text: String, card: Bool = false) throws -> Data {
        let lines = text.components(separatedBy: "\n")
        guard lines.count == 2, !lines[1].isEmpty, text.count <= maxTextLength,
              !lines.contains(where: { $0.contains(where: \.isNewline) }),
              validClock(lines[0])
        else { throw Failure.invalidText }
        guard let source = CGImageSourceCreateWithData(display as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(source) == 1
        else { throw Failure.unreadableImage }
        let (image, scale) = try decode(source, card: card)
        let width = image.width
        let height = image.height
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                  data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                  space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
              )
        else { throw Failure.renderFailed }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        try draw(clock: lines[0], date: lines[1], in: context, scale: scale)
        return try jpeg(context, quality: quality)
    }

    /// Preserve source aspect ratio and the center-stamp's proportions. Cover-sized
    /// bounds use both dimensions; do not upscale smaller stored files.
    static func cardLongestEdge(width: Int, height: Int) -> Int {
        let longer = max(width, height)
        let ratio = min(1, max(cardBounds.width / CGFloat(width), cardBounds.height / CGFloat(height)))
        return min(longer, Int(ceil(CGFloat(longer) * ratio)) + 1)
    }

    private static func decode(_ source: CGImageSource, card: Bool) throws -> (CGImage, CGFloat) {
        if card {
            guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let width = properties[kCGImagePropertyPixelWidth] as? Int, width > 0,
                  let height = properties[kCGImagePropertyPixelHeight] as? Int, height > 0,
                  max(width, height) <= MealPhotoProcessor.displayLongestEdge
            else { throw Failure.unreadableImage }
            let longest = cardLongestEdge(width: width, height: height)
            if longest < max(width, height) {
                let options: [CFString: Any] = [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceThumbnailMaxPixelSize: longest,
                    kCGImageSourceShouldCacheImmediately: true,
                ]
                guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
                else { throw Failure.unreadableImage }
                return (image, CGFloat(min(image.width, image.height)) / CGFloat(min(width, height)))
            }
        }
        guard let image = CGImageSourceCreateImageAtIndex(source, 0, nil), image.width > 0, image.height > 0
        else { throw Failure.unreadableImage }
        return (image, 1)
    }

    static func jpeg(_ context: CGContext, quality: Double) throws -> Data {
        guard let stamped = context.makeImage() else { throw Failure.renderFailed }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw Failure.renderFailed }
        // Only the pixels and the compression quality: no source properties are passed on.
        CGImageDestinationAddImage(destination, stamped, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination), output.length > 0 else { throw Failure.renderFailed }
        return output as Data
    }

    private static func validClock(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        guard bytes.count == 5, bytes[2] == 58,
              [0, 1, 3, 4].allSatisfy({ 48 ... 57 ~= bytes[$0] })
        else { return false }
        return Int(bytes[0] - 48) * 10 + Int(bytes[1] - 48) < 24 &&
            Int(bytes[3] - 48) * 10 + Int(bytes[4] - 48) < 60
    }

    private struct Line {
        let value: CTLine
        let outline: CTLine
        let width: CGFloat
        let ascent: CGFloat
        let descent: CGFloat
        var height: CGFloat {
            ascent + descent
        }
    }

    private static func measure(_ text: String, size: CGFloat) -> Line {
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font(size: size),
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 1, alpha: 1),
        ]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
        var outline = attributes
        outline[NSAttributedString.Key(kCTForegroundColorAttributeName as String)] = CGColor(gray: 0, alpha: 0.95)
        // Draw behind the unstroked white glyph so thin fills survive small JPEGs.
        outline[NSAttributedString.Key(kCTStrokeWidthAttributeName as String)] = -11
        let edge = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: outline))
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        let width = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, nil))
        return Line(value: line, outline: edge, width: width, ascent: ascent, descent: descent)
    }

    private static func font(size: CGFloat) -> CTFont {
        #if canImport(UIKit)
            UIFont.monospacedDigitSystemFont(ofSize: size, weight: .semibold) as CTFont
        #else
            NSFont.monospacedDigitSystemFont(ofSize: size, weight: .semibold) as CTFont
        #endif
    }

    private static func draw(_ line: Line, in context: CGContext) {
        let position = context.textPosition
        CTLineDraw(line.outline, context)
        context.textPosition = position
        CTLineDraw(line.value, context)
    }

    /// Scale for the shorter edge, fit both lines, and center their combined height.
    private static func draw(clock: String, date: String, in context: CGContext, scale: CGFloat) throws {
        let width = CGFloat(context.width)
        let height = CGFloat(context.height)
        var size = min(192 * scale, min(width, height) * 0.115)
        while size >= 5 * scale {
            let top = measure(clock, size: size)
            let bottom = measure(date, size: size * 0.46)
            let gap = size * 0.12
            let total = top.height + gap + bottom.height
            if max(top.width, bottom.width) <= width * 0.86, total <= height * 0.8 {
                let base = (height - total) / 2
                context.textMatrix = .identity
                context.textPosition = CGPoint(x: (width - bottom.width) / 2, y: base + bottom.descent)
                draw(bottom, in: context)
                context.textPosition = CGPoint(
                    x: (width - top.width) / 2,
                    y: base + bottom.height + gap + top.descent,
                )
                draw(top, in: context)
                return
            }
            size *= 0.88
        }
        throw Failure.renderFailed
    }
}
