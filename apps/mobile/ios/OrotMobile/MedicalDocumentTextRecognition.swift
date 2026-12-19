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
    ) throws -> String {
        try recognizeLines(in: image, orientation: orientation).joined(separator: "\n")
    }

    /// Report filtered observations separately so a consumer cannot mistake
    /// a surviving label for the only label that Vision observed.
    struct RecognizedLines {
        let lines: [String]
        let omittedObservations: Bool
    }

    static func recognizeLines(
        in image: CGImage,
        orientation: CGImagePropertyOrientation = .up,
        correctsLanguage: Bool = true,
        minimumConfidence: Float = 0,
    ) throws -> [String] {
        try recognizeLineEvidence(
            in: image,
            orientation: orientation,
            correctsLanguage: correctsLanguage,
            minimumConfidence: minimumConfidence,
        ).lines
    }

    /// The shared Vision request retains medical OCR settings by default.
    /// Package readers can prefer literal, high-confidence text.
    static func recognizeLineEvidence(
        in image: CGImage,
        orientation: CGImagePropertyOrientation = .up,
        correctsLanguage: Bool = true,
        minimumConfidence: Float = 0,
    ) throws -> RecognizedLines {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = recognitionLanguages
        request.usesLanguageCorrection = correctsLanguage
        try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
        let candidates = (request.results ?? []).map { result in
            result.topCandidates(1).first.map { (text: $0.string, confidence: $0.confidence) }
        }
        return retainConfidentLines(candidates, minimumConfidence: minimumConfidence)
    }

    static func retainConfidentLines(
        _ candidates: [(text: String, confidence: Float)?],
        minimumConfidence: Float,
    ) -> RecognizedLines {
        let lines = candidates.compactMap { candidate -> String? in
            guard let candidate, candidate.confidence >= minimumConfidence else { return nil }
            return candidate.text
        }
        return RecognizedLines(lines: lines, omittedObservations: lines.count != candidates.count)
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
