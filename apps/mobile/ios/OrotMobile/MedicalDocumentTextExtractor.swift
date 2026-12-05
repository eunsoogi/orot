import CoreGraphics
import CryptoKit
import Foundation
import PDFKit

struct MedicalDocumentTextSection {
    let id: String
    let text: String
    let pageNumber: Int?
    let startOffset: Int
    let endOffset: Int

    var bridgeValue: [String: Any] {
        var value: [String: Any] = [
            "id": id,
            "text": text,
            "startOffset": startOffset,
            "endOffset": endOffset,
        ]
        if let pageNumber {
            value["pageNumber"] = pageNumber
        }
        return value
    }
}

struct MedicalDocumentExtraction {
    let contentHash: String
    let sections: [MedicalDocumentTextSection]
}

enum MedicalDocumentExtractionFailure: Error, Equatable {
    case unsupportedDocument
    case unsupportedTextEncoding
    case emptyDocument
    /// Some, but not all, PDF pages produced no text. Carries one-based page numbers in ascending order.
    case unreadablePDFPages([Int])

    var code: String {
        switch self {
        case .unsupportedDocument: "UNSUPPORTED_DOCUMENT"
        case .unsupportedTextEncoding: "UNSUPPORTED_TEXT_ENCODING"
        case .emptyDocument: "EMPTY_DOCUMENT"
        case .unreadablePDFPages: "PDF_PAGES_UNREADABLE"
        }
    }
}

/// Reads text from one rendered PDF page image; returns an empty string when no text is found.
typealias MedicalDocumentPageTextRecognizer = (CGImage) throws -> String

enum MedicalDocumentTextExtractor {
    /// Extracts PDF text page by page or UTF-8 text; offsets are half-open UTF-16 code-unit ranges.
    ///
    /// PDF pages with selectable text keep that text. Pages without it are rendered
    /// and passed to `recognizePageText`, which defaults to on-device Vision OCR.
    static func extract(
        data: Data,
        fileExtension: String,
        recognizePageText: MedicalDocumentPageTextRecognizer = { try MedicalDocumentTextRecognition.recognizeText(in: $0) },
    ) throws -> MedicalDocumentExtraction {
        let sections: [MedicalDocumentTextSection]
        switch fileExtension.lowercased() {
        case "pdf":
            sections = try extractPDF(data, recognizePageText: recognizePageText)
        case "txt":
            sections = try extractPlainText(data)
        default:
            throw MedicalDocumentExtractionFailure.unsupportedDocument
        }

        guard !sections.isEmpty else { throw MedicalDocumentExtractionFailure.emptyDocument }
        let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        return MedicalDocumentExtraction(contentHash: "sha256:\(digest)", sections: sections)
    }

    private static func extractPlainText(_ data: Data) throws -> [MedicalDocumentTextSection] {
        guard var text = String(data: data, encoding: .utf8) else {
            throw MedicalDocumentExtractionFailure.unsupportedTextEncoding
        }
        if text.first == "\u{FEFF}" {
            text.removeFirst()
        }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw MedicalDocumentExtractionFailure.emptyDocument
        }
        return [section(text: text, pageNumber: nil)]
    }

    /// Reads every page and refuses the whole document if any page stays unread.
    ///
    /// Partial text is never returned: a review screen showing only the readable
    /// pages could be saved as if it were the complete checkup result. When no page
    /// yields text the document is treated as empty; otherwise the unread page
    /// numbers are reported so the user knows which pages to rescan.
    private static func extractPDF(
        _ data: Data,
        recognizePageText: MedicalDocumentPageTextRecognizer,
    ) throws -> [MedicalDocumentTextSection] {
        guard let document = PDFDocument(data: data), !document.isLocked else {
            throw MedicalDocumentExtractionFailure.unsupportedDocument
        }
        guard document.pageCount > 0 else {
            throw MedicalDocumentExtractionFailure.emptyDocument
        }

        var sections: [MedicalDocumentTextSection] = []
        var unreadablePages: [Int] = []
        for index in 0 ..< document.pageCount {
            let pageNumber = index + 1
            guard let page = document.page(at: index) else {
                unreadablePages.append(pageNumber)
                continue
            }
            let text = try pageText(page, recognizePageText: recognizePageText)
            if text.isEmpty {
                unreadablePages.append(pageNumber)
            } else {
                sections.append(section(text: text, pageNumber: pageNumber))
            }
        }
        guard !sections.isEmpty else { throw MedicalDocumentExtractionFailure.emptyDocument }
        guard unreadablePages.isEmpty else {
            throw MedicalDocumentExtractionFailure.unreadablePDFPages(unreadablePages)
        }
        return sections
    }

    /// Prefers the page's selectable text and falls back to OCR only for image-only pages,
    /// so text PDFs keep their exact characters and never pay the OCR cost.
    private static func pageText(
        _ page: PDFPage,
        recognizePageText: MedicalDocumentPageTextRecognizer,
    ) throws -> String {
        let selectable = (page.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard selectable.isEmpty else { return selectable }
        // Release each page bitmap before rendering the next one on long scans.
        return try autoreleasepool {
            guard let image = MedicalDocumentTextRecognition.renderedImage(of: page) else { return "" }
            return try recognizePageText(image).trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    private static func section(
        text: String,
        pageNumber: Int?,
    ) -> MedicalDocumentTextSection {
        MedicalDocumentTextSection(
            id: UUID().uuidString.lowercased(),
            text: text,
            pageNumber: pageNumber,
            startOffset: 0,
            endOffset: text.utf16.count,
        )
    }
}
