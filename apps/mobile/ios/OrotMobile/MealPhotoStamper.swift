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

/// Draws the meal time onto a copy of a stored display photo.
///
/// The input is always the clean display copy `<id>.jpg`, never an earlier stamped copy, so a
/// changed meal time replaces the old text instead of covering it and JPEG loss happens once.
/// The text is one line in the lower-left corner on a dark pill: white medium-weight system
/// text with monospaced digits on `rgba(16, 19, 24, 0.76)`, which keeps at least 8.64:1
/// contrast over pure white and 19.32:1 over pure black. Sizes scale with the shorter image
/// edge and shrink until the line fits, so no aspect ratio wraps or clips it. The output has
/// the input's pixel size, JPEG quality 0.85 like the display copy, and no metadata: only the
/// rendered pixels are written, so no EXIF, location, device, or embedded thumbnail data exists.
/// The caller supplies the text already formatted in the meal's own UTC offset and the app
/// language; this renderer neither formats nor interprets times.
enum MealPhotoStamper {
    static let quality = 0.85
    static let maxTextLength = 80

    enum Failure: Error, Equatable {
        case unreadableImage
        case invalidText
        case renderFailed
    }

    /// Pixel geometry of the drawn pill. Values follow the design formulas in pixels.
    struct Layout: Equatable {
        var fontSize: CGFloat
        var margin: CGFloat
        var padX: CGFloat
        var padY: CGFloat
    }

    static func stamp(_ display: Data, text: String) throws -> Data {
        guard !text.isEmpty, text.count <= maxTextLength, !text.contains(where: \.isNewline) else {
            throw Failure.invalidText
        }
        guard let source = CGImageSourceCreateWithData(display as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(source) == 1,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              image.width > 0, image.height > 0
        else { throw Failure.unreadableImage }
        let width = image.width
        let height = image.height
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                  data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                  space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
              )
        else { throw Failure.renderFailed }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let fitted = fit(text: text, width: CGFloat(width), height: CGFloat(height))
        draw(fitted.line, layout: fitted.layout, metrics: fitted.metrics, in: context)
        return try jpeg(context, quality: quality)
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

    /// Starting sizes from the shorter edge: margin 3.5% (at least 12 px), font 4.0%
    /// clamped to 14...80 px, and pill padding proportional to the font.
    static func baseLayout(width: CGFloat, height: CGFloat) -> Layout {
        let shortEdge = min(width, height)
        let fontSize = min(80, max(14, (shortEdge * 0.04).rounded()))
        return Layout(fontSize: fontSize, margin: max(12, (shortEdge * 0.035).rounded()), padX: 0, padY: 0)
            .withPadding()
    }

    struct Metrics {
        let width: CGFloat
        let ascent: CGFloat
        let descent: CGFloat
    }

    /// Shrinks the font in proportion to the overflow (not below 10 px), then relaxes the
    /// margin to 2% of the width (at least 6 px), and finally steps the font down until the
    /// single line fits. Very narrow images get smaller text rather than clipped text.
    static func fit(text: String, width: CGFloat, height: CGFloat) -> (line: CTLine, layout: Layout, metrics: Metrics) {
        var layout = baseLayout(width: width, height: height)
        var (line, metrics) = measure(text, fontSize: layout.fontSize)
        if metrics.width > layout.maxTextWidth(imageWidth: width) {
            let scale = layout.maxTextWidth(imageWidth: width) / metrics.width
            layout.fontSize = max(10, (layout.fontSize * scale).rounded(.down))
            layout = layout.withPadding()
            (line, metrics) = measure(text, fontSize: layout.fontSize)
        }
        if metrics.width > layout.maxTextWidth(imageWidth: width) {
            layout.margin = max(6, (width * 0.02).rounded())
        }
        while metrics.width > layout.maxTextWidth(imageWidth: width), layout.fontSize > 1 {
            layout.fontSize -= 1
            layout = layout.withPadding()
            (line, metrics) = measure(text, fontSize: layout.fontSize)
        }
        return (line, layout, metrics)
    }

    static func measure(_ text: String, fontSize: CGFloat) -> (CTLine, Metrics) {
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font(size: fontSize),
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1),
        ]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
        let width = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, nil))
        return (line, Metrics(width: ceil(width), ascent: ascent, descent: descent))
    }

    /// The system font with monospaced digits, like the on-screen time capsule, in medium
    /// weight so thin strokes survive 4:2:0 JPEG chroma subsampling.
    private static func font(size: CGFloat) -> CTFont {
        #if canImport(UIKit)
            UIFont.monospacedDigitSystemFont(ofSize: size, weight: .medium) as CTFont
        #else
            NSFont.monospacedDigitSystemFont(ofSize: size, weight: .medium) as CTFont
        #endif
    }

    /// Core Graphics has a bottom-left origin, so the pill sits `margin` above the bottom edge.
    private static func draw(_ line: CTLine, layout: Layout, metrics: Metrics, in context: CGContext) {
        let pill = pillRect(layout: layout, metrics: metrics)
        context.setFillColor(CGColor(srgbRed: 16 / 255, green: 19 / 255, blue: 24 / 255, alpha: 0.76))
        let radius = pill.height / 2
        context.addPath(CGPath(roundedRect: pill, cornerWidth: radius, cornerHeight: radius, transform: nil))
        context.fillPath()
        context.textMatrix = .identity
        context.textPosition = CGPoint(x: pill.minX + layout.padX, y: pill.minY + layout.padY + metrics.descent)
        CTLineDraw(line, context)
    }

    static func pillRect(layout: Layout, metrics: Metrics) -> CGRect {
        let height = ceil(metrics.ascent + metrics.descent) + 2 * layout.padY
        return CGRect(x: layout.margin, y: layout.margin, width: metrics.width + 2 * layout.padX, height: height)
    }
}

extension MealPhotoStamper.Layout {
    /// Pill padding keeps the on-screen capsule's proportions: 0.65 and 0.28 of the font size.
    func withPadding() -> Self {
        var copy = self
        copy.padX = (fontSize * 0.65).rounded()
        copy.padY = (fontSize * 0.28).rounded()
        return copy
    }

    func maxTextWidth(imageWidth: CGFloat) -> CGFloat {
        imageWidth - 2 * margin - 2 * padX
    }
}
