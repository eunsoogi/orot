import CoreGraphics
import CoreText
import Foundation

/// Native raster for local, already protected originals. Never renders OCR or makes a copy on disk.
enum MedicalDocumentFileRaster {
    static func pdf(_ bytes: Data) -> CGPDFDocument? {
        guard let provider = CGDataProvider(data: bytes as CFData),
              let document = CGPDFDocument(provider), !document.isEncrypted || document.isUnlocked,
              document.numberOfPages > 0 else { return nil }
        return document
    }

    static func originalText(_ bytes: Data) -> String? {
        guard let text = String(data: bytes, encoding: .utf8), !text.isEmpty,
              !text.unicodeScalars.contains(where: { $0.value == 0 })
        else { return nil }
        return text
    }

    static func fittedPage(_ page: CGPDFPage, maximum side: CGFloat) -> CGSize? {
        let source = page.getBoxRect(.cropBox)
        let rotated = abs(page.rotationAngle % 180) == 90
        let width = rotated ? source.height : source.width
        let height = rotated ? source.width : source.height
        let scale = side / max(width, height)
        guard width.isFinite, height.isFinite, scale.isFinite, width > 0, height > 0
        else { return nil }
        return CGSize(width: max(1, floor(width * scale)), height: max(1, floor(height * scale)))
    }

    static func paintPage(_ page: CGPDFPage, in rect: CGRect, on context: CGContext) {
        context.saveGState()
        context.clip(to: rect)
        context.concatenate(page.getDrawingTransform(.cropBox, rect: rect, rotate: 0, preserveAspectRatio: true))
        context.drawPDFPage(page)
        context.restoreGState()
    }

    static func thumbnail(_ bytes: Data, fileExtension: String, side: Int) -> CGImage? {
        switch fileExtension {
        case "pdf":
            guard let page = pdf(bytes)?.page(at: 1),
                  let size = fittedPage(page, maximum: CGFloat(side))
            else { return nil }
            return bitmap(width: Int(size.width), height: Int(size.height)) { context, rect in
                paintPage(page, in: rect, on: context)
            }
        case "txt":
            guard let text = originalText(bytes) else { return nil }
            return bitmap(width: side, height: side) { context, rect in
                let start = String(text.prefix(1200))
                let font = CTFontCreateWithName("Helvetica" as CFString, 13, nil)
                let content = NSAttributedString(string: start, attributes: [
                    NSAttributedString.Key(rawValue: kCTFontAttributeName as String): font,
                    NSAttributedString.Key(rawValue: kCTForegroundColorAttributeName as String): CGColor(gray: 0.12, alpha: 1),
                ])
                let framesetter = CTFramesetterCreateWithAttributedString(content as CFAttributedString)
                let path = CGPath(rect: rect.insetBy(dx: 12, dy: 12), transform: nil)
                let frame = CTFramesetterCreateFrame(framesetter, CFRange(), path, nil)
                CTFrameDraw(frame, context)
            }
        default:
            return nil
        }
    }

    private static func bitmap(
        width: Int, height: Int, paint: (CGContext, CGRect) -> Void,
    ) -> CGImage? {
        guard (1 ... 240).contains(width), (1 ... 240).contains(height),
              let context = CGContext(
                  data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                  space: CGColorSpaceCreateDeviceRGB(),
                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
              )
        else { return nil }
        let target = CGRect(x: 0, y: 0, width: width, height: height)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(target)
        paint(context, target)
        return context.makeImage()
    }
}

/// An admitted original remains native and in memory. PDF annotation actions are never interpreted.
struct MedicalDocumentViewerOriginal: Sendable {
    enum Content: Sendable {
        case pdf(Data)
        case text(String)
    }

    let content: Content
    let file: MedicalDocumentThumbnailFileHold

    init?(bytes: Data, fileExtension: String, file: MedicalDocumentThumbnailFileHold) {
        switch fileExtension {
        case "pdf":
            guard MedicalDocumentFileRaster.pdf(bytes) != nil else { return nil }
            content = .pdf(bytes)
        case "txt":
            guard let text = MedicalDocumentFileRaster.originalText(bytes) else { return nil }
            content = .text(text)
        default:
            return nil
        }
        self.file = file
    }
}
