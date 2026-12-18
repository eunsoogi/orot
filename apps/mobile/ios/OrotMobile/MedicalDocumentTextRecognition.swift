import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import Vision

/// On-device text recognition shared by photo and scanned-PDF import.
///
/// Photos and image-only PDF pages use the same Vision settings so that both
/// import paths read Korean and English checkup results the same way. Text never
/// leaves the device; callers decide whether an empty result refuses the import.
enum MedicalDocumentTextRecognition {
    /// Ordered by expected frequency in Korean checkup results; Vision uses the order as a priority hint.
    static let recognitionLanguages = ["ko-KR", "en-US"]

    /// Longest rendered PDF page side in pixels. About 3x of 72 dpi for letter or A4
    /// pages, which keeps small table text legible while bounding per-page memory
    /// (one 8-bit RGBA bitmap of at most about 36 MB lives at a time).
    static let maximumRenderedPageSide: CGFloat = 3000

    /// Returns recognized lines joined by newlines, or an empty string when Vision finds no text.
    /// Throws only when Vision itself fails, which callers treat as an import failure rather than an unread page.
    static func recognizeText(
        in image: CGImage,
        orientation: CGImagePropertyOrientation = .up,
        tracked: MedicalDocumentReadCancellation? = nil,
        remainingUTF8Bytes: Int? = nil,
    ) throws -> String {
        try tracked?.check()
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = recognitionLanguages
        request.usesLanguageCorrection = true
        try tracked?.beginVision { request.cancel() }
        defer { tracked?.finishVision() }
        try tracked?.check()
        do {
            try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
        } catch {
            try tracked?.check()
            throw error
        }
        try tracked?.check()
        guard let remainingUTF8Bytes else {
            return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
        }
        var lines: [String] = []
        var remaining = remainingUTF8Bytes
        for observation in request.results ?? [] {
            try tracked?.check()
            guard let line = observation.topCandidates(1).first?.string else { continue }
            let separatorBytes = lines.isEmpty ? 0 : 1
            guard remaining >= separatorBytes, let bytes = limitedUTF8Bytes(line, atMost: remaining - separatorBytes)
            else { throw MedicalDocumentExtractionFailure.extractionLimit }
            remaining -= bytes + separatorBytes
            lines.append(line)
        }
        return lines.joined(separator: "\n")
    }

    /// Rasterizes one PDF page on an opaque white background for OCR.
    ///
    /// Uses the crop box with the page's own rotation applied, so a page stored
    /// sideways is upright in the image and Vision can read it with `.up`.
    /// Returns nil when the page has no drawable area or a bitmap cannot be allocated.
    static func renderedImage(of page: PDFPage) -> CGImage? {
        let box = PDFDisplayBox.cropBox
        let pageSize = page.bounds(for: box).applying(page.transform(for: box)).standardized.size
        let longestSide = max(pageSize.width, pageSize.height)
        guard longestSide > 0 else { return nil }
        let scale = min(3, maximumRenderedPageSide / longestSide)
        let width = Int((pageSize.width * scale).rounded())
        let height = Int((pageSize.height * scale).rounded())
        guard width > 0, height > 0,
              let context = CGContext(
                  data: nil,
                  width: width,
                  height: height,
                  bitsPerComponent: 8,
                  bytesPerRow: 0,
                  space: CGColorSpaceCreateDeviceRGB(),
                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
              )
        else { return nil }
        // Scanned pages may rely on a transparent background; white keeps dark text distinguishable.
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.scaleBy(x: scale, y: scale)
        // PDFKit applies the crop-box origin and page rotation while drawing.
        page.draw(with: box, to: context)
        return context.makeImage()
    }
}

/// Live selected file OCR only. Lock serializes request registration with
/// cancel; no Apple API is called while the lock is held.
final class MedicalDocumentReadCancellation: @unchecked Sendable {
    private let lock = NSLock()
    private var cancelled = false
    private var cancelVision: (() -> Void)?

    func check() throws {
        if lock.withLock({ cancelled }) {
            throw CancellationError()
        }
        try Task.checkCancellation()
    }

    func beginVision(_ cancel: @escaping () -> Void) throws {
        let accepted = lock.withLock {
            guard !cancelled else { return false }
            cancelVision = cancel
            return true
        }
        guard accepted else {
            cancel()
            throw CancellationError()
        }
    }

    func finishVision() {
        lock.withLock { cancelVision = nil }
    }

    func cancel() {
        let action = lock.withLock {
            cancelled = true
            let action = cancelVision
            cancelVision = nil
            return action
        }
        action?()
    }
}

/// Guarantees incremental, allocation-free UTF-8 admission for text returned by PDFKit or Vision.
func limitedUTF8Bytes(_ text: String, atMost limit: Int) -> Int? {
    guard limit >= 0, limit < Int.max else { return nil }
    let bytes = text.utf8.prefix(limit + 1).count
    return bytes <= limit ? bytes : nil
}
