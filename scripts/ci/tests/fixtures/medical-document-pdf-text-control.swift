import CoreGraphics
import CoreText
import Foundation
import PDFKit

// Host control for Medical Documents PDF extraction. Every PDF here is synthetic
// and generated in memory; no real document is read. Fake recognizers prove page
// iteration and refusal rules; one case runs real on-device Vision OCR on macOS.

enum ControlFailure: Error, CustomStringConvertible {
    case failed(String)
    var description: String {
        switch self { case let .failed(message): message }
    }
}

func expect(_ condition: @autoclosure () -> Bool, _ message: String) throws {
    if !condition() {
        throw ControlFailure.failed(message)
    }
}

func expectFailure(
    _ expected: MedicalDocumentExtractionFailure,
    _ message: String,
    _ operation: () throws -> Void,
) throws {
    do {
        try operation()
    } catch let failure as MedicalDocumentExtractionFailure {
        try expect(failure == expected, "\(message): got \(failure)")
        return
    }
    throw ControlFailure.failed("\(message): no failure")
}

let pageBounds = CGRect(x: 0, y: 0, width: 612, height: 792)

enum SyntheticPage {
    /// Selectable text drawn with Core Text.
    case text(String)
    /// A raster image of the text, so the page has no selectable text, like a scan.
    case scanned(String)
    /// A raster image with no marks, like a blank scanned back side.
    case blank
}

func drawText(_ text: String, in context: CGContext, fontSize: CGFloat) {
    let font = CTFontCreateWithName("Helvetica" as CFString, fontSize, nil)
    let attributed = NSAttributedString(
        string: text,
        attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font],
    )
    context.textPosition = CGPoint(x: 40, y: pageBounds.height - 120)
    CTLineDraw(CTLineCreateWithAttributedString(attributed), context)
}

func rasterPage(_ text: String?) -> CGImage {
    let scale: CGFloat = 2
    let context = CGContext(
        data: nil,
        width: Int(pageBounds.width * scale),
        height: Int(pageBounds.height * scale),
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
    )!
    context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: context.width, height: context.height))
    context.scaleBy(x: scale, y: scale)
    if let text {
        drawText(text, in: context, fontSize: 36)
    }
    return context.makeImage()!
}

func syntheticPDF(_ pages: [SyntheticPage]) -> Data {
    let data = NSMutableData()
    var mediaBox = pageBounds
    let consumer = CGDataConsumer(data: data as CFMutableData)!
    let context = CGContext(consumer: consumer, mediaBox: &mediaBox, nil)!
    for page in pages {
        context.beginPDFPage(nil)
        switch page {
        case let .text(text): drawText(text, in: context, fontSize: 24)
        case let .scanned(text): context.draw(rasterPage(text), in: pageBounds)
        case .blank: context.draw(rasterPage(nil), in: pageBounds)
        }
        context.endPDFPage()
    }
    context.closePDF()
    return data as Data
}

/// Returns scripted OCR results in call order and records how many pages were rendered.
final class ScriptedRecognizer {
    private var results: [String]
    private(set) var renderedSizes: [CGSize] = []
    init(_ results: [String]) {
        self.results = results
    }

    func recognize(_ image: CGImage) throws -> String {
        renderedSizes.append(CGSize(width: image.width, height: image.height))
        guard !results.isEmpty else { throw ControlFailure.failed("unexpected OCR call") }
        return results.removeFirst()
    }
}

func extract(_ pages: [SyntheticPage], _ recognizer: ScriptedRecognizer) throws -> MedicalDocumentExtraction {
    try MedicalDocumentTextExtractor.extract(
        data: syntheticPDF(pages),
        fileExtension: "pdf",
        recognizePageText: recognizer.recognize,
    )
}

@main
enum MedicalDocumentPDFTextControl {
    static func main() {
        do {
            try run()
            print("medical-document-pdf-text-controls-pass")
        } catch {
            FileHandle.standardError.write(Data("\(error)\n".utf8))
            exit(1)
        }
    }

    static func run() throws {
        // Text PDFs keep selectable text and never invoke OCR.
        let textOnly = ScriptedRecognizer([])
        let text = try extract([.text("Synthetic first page"), .text("Synthetic second page")], textOnly)
        try expect(text.sections.map(\.pageNumber) == [1, 2], "text page numbers")
        try expect(text.sections[1].text.contains("Synthetic second page"), "text page content")
        try expect(textOnly.renderedSizes.isEmpty, "text pages must not be rendered for OCR")

        // Every image-only page is rendered and recognized in page order.
        let scanned = ScriptedRecognizer([" Synthetic OCR one \n", "Synthetic OCR two"])
        let scannedResult = try extract([.scanned("A"), .scanned("B")], scanned)
        try expect(scanned.renderedSizes.count == 2, "each scanned page is recognized once")
        try expect(scannedResult.sections.map(\.pageNumber) == [1, 2], "scanned page numbers")
        try expect(scannedResult.sections.map(\.text) == ["Synthetic OCR one", "Synthetic OCR two"], "trimmed OCR text")
        try expect(scannedResult.sections[0].endOffset == "Synthetic OCR one".utf16.count, "UTF-16 end offset")
        let rendered = scanned.renderedSizes[0]
        try expect(rendered.width == 1836 && rendered.height == 2376, "letter page renders at 3x: \(rendered)")

        // Mixed documents only OCR the page without selectable text.
        let mixed = ScriptedRecognizer(["Synthetic OCR middle"])
        let mixedResult = try extract([.text("Synthetic text start"), .scanned("M"), .text("Synthetic text end")], mixed)
        try expect(mixed.renderedSizes.count == 1, "only the image page is recognized")
        try expect(mixedResult.sections.map(\.pageNumber) == [1, 2, 3], "mixed page numbers")
        try expect(mixedResult.sections[1].text == "Synthetic OCR middle", "mixed OCR page text")

        // A partly unreadable scan is refused and names the unread pages; no partial text is returned.
        try expectFailure(.unreadablePDFPages([2, 4]), "partial OCR failure") {
            _ = try extract(
                [.scanned("1"), .blank, .text("Synthetic text three"), .blank],
                ScriptedRecognizer(["Synthetic OCR one", " \n", "   "]),
            )
        }
        try expect(
            MedicalDocumentExtractionFailure.unreadablePDFPages([2]).code == "PDF_PAGES_UNREADABLE",
            "bridge error code",
        )

        // A scan where no page yields text keeps the existing empty-document refusal.
        try expectFailure(.emptyDocument, "all pages unread") {
            _ = try extract([.blank, .blank], ScriptedRecognizer(["", ""]))
        }

        // A Vision failure is an import failure, not a silently skipped page.
        do {
            _ = try extract([.scanned("X"), .scanned("Y")], ScriptedRecognizer([]))
            throw ControlFailure.failed("recognizer error must propagate")
        } catch ControlFailure.failed("unexpected OCR call") {}

        try boundedSelectedFileControls()

        // Rotated pages are rendered upright with swapped dimensions.
        let rotatedDocument = PDFDocument(data: syntheticPDF([.blank]))!
        let rotatedPage = rotatedDocument.page(at: 0)!
        rotatedPage.rotation = 90
        let rotatedImage = MedicalDocumentTextRecognition.renderedImage(of: rotatedPage)!
        try expect(rotatedImage.width == 2376 && rotatedImage.height == 1836, "rotated render size")

        // Real on-device Vision OCR with the shared ko-KR and en-US settings.
        let real = try MedicalDocumentTextExtractor.extract(
            data: syntheticPDF([.scanned("Synthetic checkup 120"), .scanned("검진 결과 정상")]),
            fileExtension: "pdf",
        )
        try expect(real.sections.map(\.pageNumber) == [1, 2], "real OCR page numbers")
        try expect(real.sections[0].text.contains("Synthetic checkup 120"), "real OCR English: \(real.sections[0].text)")
        try expect(real.sections[1].text.contains("검진"), "real OCR Korean: \(real.sections[1].text)")
        try expectFailure(.unreadablePDFPages([2]), "real OCR blank page") {
            _ = try MedicalDocumentTextExtractor.extract(
                data: syntheticPDF([.scanned("Synthetic checkup 120"), .blank]),
                fileExtension: "pdf",
            )
        }
    }
    static func boundedSelectedFileControls() throws {
        let cancellation = MedicalDocumentReadCancellation()
        let limited = MedicalDocumentExtractionLimits(maximumPages: 2, maximumUTF8Bytes: 40, cancellation: cancellation)
        let pages = ScriptedRecognizer([])
        try expectFailure(.extractionLimit, "page cap before any recognition") {
            _ = try MedicalDocumentTextExtractor.extract(
                data: syntheticPDF(Array(repeating: .scanned("bounded"), count: 3)),
                fileExtension: "pdf", limits: limited, recognizePageText: pages.recognize,
            )
        }
        try expect(pages.renderedSizes.isEmpty, "oversized PDF did not run OCR")
        let oversized = ScriptedRecognizer([String(repeating: "a", count: 25), String(repeating: "é", count: 12)])
        try expectFailure(.extractionLimit, "aggregate UTF-8 cap counts bytes, not characters") {
            _ = try MedicalDocumentTextExtractor.extract(
                data: syntheticPDF([.scanned("one"), .scanned("two")]), fileExtension: "pdf",
                limits: limited, recognizePageText: oversized.recognize,
            )
        }
        try expectFailure(.extractionLimit, "TXT cap before decoding") {
            _ = try MedicalDocumentTextExtractor.extract(
                data: Data(String(repeating: "é", count: 21).utf8), fileExtension: "txt", limits: limited,
            )
        }
        var visionCancelled = false
        try cancellation.beginVision { visionCancelled = true }
        cancellation.cancel()
        try expect(visionCancelled, "active Vision request cancelled")
        var lateRecognition = false
        do {
            _ = try MedicalDocumentTextExtractor.extract(
                data: syntheticPDF([.scanned("old")]), fileExtension: "pdf", limits: limited,
                recognizePageText: { _ in lateRecognition = true; return "not allowed" },
            )
            throw ControlFailure.failed("cancelled extraction must not publish")
        } catch is CancellationError {}
        try expect(!lateRecognition, "no work can start after cancellation")
    }

}
