import CoreText
import UIKit

/// Retain only the last published projection. An inactive/locked change never calls prepare.
struct MedicalDocumentSettledProjection<Key: Equatable, Output> {
    private var settled: (key: Key, output: Output)?

    mutating func resolve(
        _ key: Key, mayPrepare: () -> Bool, prepare: () -> Output?, publish: () -> Bool,
    ) -> (output: Output, refreshed: Bool)? {
        if settled?.key != key, mayPrepare(), let next = prepare(), publish() {
            settled = (key, next)
            return (next, true)
        }
        return settled.map { ($0.output, false) }
    }

    mutating func clear() {
        settled = nil
    }
}

@MainActor
final class MedicalDocumentViewerPage: UIView {
    private struct Layout: Equatable {
        let generation: UInt64
        let size: CGSize
        let scale: CGFloat
        let font: String
        let fontSize: CGFloat
        let style: UIUserInterfaceStyle
    }

    private struct Projection {
        let bitmap: CGImage
        let logicalSize: CGSize
        let label: String?
        let textEnd: Int?
    }

    var canPrepare: (() -> Bool)?
    var admitPaint: (() -> Bool)?
    var keepPaint: (() -> Bool)?
    var page: CGPDFPage?
    var pageLabel: String?
    var text: (body: NSString, offset: Int, pageEnd: (Int) -> Void)?
    private var generation: UInt64 = 0
    private var last = MedicalDocumentSettledProjection<Layout, Projection>()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .systemBackground
        contentMode = .redraw
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        nil
    }

    func invalidatePage() {
        generation &+= 1
        setNeedsDisplay()
    }

    func withdraw() {
        canPrepare = nil
        admitPaint = nil
        keepPaint = nil
        page = nil
        text = nil
        last.clear()
        accessibilityLabel = nil
        isAccessibilityElement = false
        isHidden = true
    }

    override func draw(_: CGRect) {
        guard let context = UIGraphicsGetCurrentContext(), keepPaint?() == true else { return }
        let font = UIFont.preferredFont(forTextStyle: .body)
        let layout = Layout(
            generation: generation, size: bounds.size, scale: traitCollection.displayScale,
            font: font.fontName, fontSize: font.pointSize, style: traitCollection.userInterfaceStyle,
        )
        // Resolve against a value copy, since admission may synchronously retire this view.
        var requested = last
        guard let visible = requested.resolve(layout, mayPrepare: { canPrepare?() == true }, prepare: {
            prepareBitmap(layout)
        }, publish: { admitPaint?() == true }), keepPaint?() == true else { return }
        last = requested
        let ratio = min(bounds.width / visible.output.logicalSize.width, bounds.height / visible.output.logicalSize.height)
        guard ratio.isFinite, ratio > 0 else { return }
        let size = CGSize(width: visible.output.logicalSize.width * ratio, height: visible.output.logicalSize.height * ratio)
        let rect = CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height)
        context.translateBy(x: 0, y: bounds.height)
        context.scaleBy(x: 1, y: -1)
        context.draw(visible.output.bitmap, in: rect)
        if visible.refreshed {
            accessibilityTraits = visible.output.textEnd == nil ? .image : .staticText
            accessibilityLabel = visible.output.label
            if let next = visible.output.textEnd {
                text?.pageEnd(next)
            }
            isAccessibilityElement = true
        }
    }

    private func prepareBitmap(_ layout: Layout) -> Projection? {
        let size = layout.size
        guard size.width.isFinite, size.height.isFinite, size.width > 0, size.height > 0 else { return nil }
        // Explicit stride and ≤2,048² pixels bound each ephemeral native projection to 16 MiB.
        let density = min(max(1, layout.scale), 2048 / max(size.width, size.height))
        guard density.isFinite, density > 0 else { return nil }
        let width = max(1, min(2048, Int((size.width * density).rounded(.up))))
        let height = max(1, min(2048, Int((size.height * density).rounded(.up))))
        guard let target = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ) else { return nil }
        target.scaleBy(x: CGFloat(width) / size.width, y: CGFloat(height) / size.height)
        let rect = CGRect(origin: .zero, size: size)
        let background = page == nil ? UIColor.systemBackground.resolvedColor(with: traitCollection) : UIColor.white
        target.setFillColor(background.cgColor)
        target.fill(rect)
        if let page {
            MedicalDocumentFileRaster.paintPage(page, in: rect, on: target)
            guard let bitmap = target.makeImage() else { return nil }
            return Projection(bitmap: bitmap, logicalSize: size, label: pageLabel, textEnd: nil)
        }
        guard let text, let visible = makeTextFrame(text.body, at: text.offset, layout: layout) else { return nil }
        CTFrameDraw(visible.frame, target)
        guard let bitmap = target.makeImage() else { return nil }
        return Projection(bitmap: bitmap, logicalSize: size, label: visible.label, textEnd: text.offset + visible.count)
    }

    private func makeTextFrame(
        _ body: NSString, at offset: Int, layout: Layout,
    ) -> (frame: CTFrame, label: String, count: Int)? {
        let area = CGRect(origin: .zero, size: layout.size).insetBy(dx: 24, dy: 20)
        guard offset < body.length, area.width > 0, area.height > 0 else { return nil }
        var end = min(offset + 2048, body.length)
        if end < body.length, (0xD800 ... 0xDBFF).contains(body.character(at: end - 1)) {
            end -= 1
        }
        let section = body.substring(with: NSRange(location: offset, length: end - offset))
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(rawValue: kCTFontAttributeName as String): CTFontCreateWithName(layout.font as CFString, layout.fontSize, nil),
            NSAttributedString.Key(rawValue: kCTForegroundColorAttributeName as String): UIColor.label.resolvedColor(with: traitCollection).cgColor,
        ]
        let content = NSAttributedString(string: section, attributes: attributes)
        let setter = CTFramesetterCreateWithAttributedString(content as CFAttributedString)
        let frame = CTFramesetterCreateFrame(setter, CFRange(), CGPath(rect: area, transform: nil), nil)
        let count = CTFrameGetVisibleStringRange(frame).length
        guard count > 0 else { return nil }
        return (frame, (section as NSString).substring(to: count), count)
    }
}
