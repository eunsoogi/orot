import Foundation
import UIKit

/// Creates synthetic files only for Simulator test launches; selection still goes through UIKit.
enum MedicalDocumentPickerTestFixtures {
    static func prepareDirectoryIfRequested() throws -> URL? {
        #if OROT_TESTS && targetEnvironment(simulator)
            let arguments = ProcessInfo.processInfo.arguments
            guard
                let index = arguments.firstIndex(of: "-OROT_TEST_MEDICAL_DOCUMENT_FIXTURE"),
                arguments.indices.contains(index + 1)
            else {
                return nil
            }

            let fixture = arguments[index + 1]
            let filename: String
            let data: Data
            switch fixture {
            case "text-pdf":
                filename = "MedicalDocumentTextFixture.pdf"
                data = textPDF()
            case "plain-text":
                filename = "MedicalDocumentPlainTextFixture.txt"
                let lines = (1 ... 120).map { "Synthetic viewer paragraph \($0). No real medical data." }
                data = Data(lines.joined(separator: "\n").utf8)
            case "scanned-pdf":
                filename = "MedicalDocumentScannedFixture.pdf"
                data = scannedPDF()
            default:
                throw NSError(domain: "MedicalDocumentPickerTestFixtures", code: 1)
            }

            let documents = try FileManager.default.url(
                for: .documentDirectory,
                in: .userDomainMask,
                appropriateFor: nil,
                create: true,
            )
            let directory = documents.appendingPathComponent(
                "MedicalDocumentPickerFixtures",
                isDirectory: true,
            )
            try FileManager.default.createDirectory(
                at: directory,
                withIntermediateDirectories: true,
            )
            try data.write(
                to: directory.appendingPathComponent(filename),
                options: .atomic,
            )
            return directory
        #else
            return nil
        #endif
    }

    #if OROT_TESTS && targetEnvironment(simulator)
        private static func textPDF() -> Data {
            let bounds = CGRect(x: 0, y: 0, width: 612, height: 792)
            return UIGraphicsPDFRenderer(bounds: bounds).pdfData { renderer in
                // Keep deterministic first-page payloads and duplicates, with enough sections to require real page scrolling.
                let pages = ["Synthetic medical document page one", "Synthetic medical document page two"]
                    + (3 ... 12).map { "Synthetic medical document page \($0)" }
                for text in pages {
                    renderer.beginPage()
                    text.draw(
                        at: CGPoint(x: 30, y: 40),
                        withAttributes: [.font: UIFont.systemFont(ofSize: 14)],
                    )
                }
            }
        }

        /// Two image-only pages: a readable synthetic scan and a blank scanned back side,
        /// so OCR runs and the import is refused for naming the unread second page.
        private static func scannedPDF() -> Data {
            let bounds = CGRect(x: 0, y: 0, width: 612, height: 792)
            let scan = { (text: String?) in
                UIGraphicsImageRenderer(size: bounds.size).image { _ in
                    UIColor.white.setFill()
                    UIRectFill(CGRect(origin: .zero, size: bounds.size))
                    (text as NSString?)?.draw(
                        at: CGPoint(x: 30, y: 40),
                        withAttributes: [.font: UIFont.systemFont(ofSize: 28)],
                    )
                }
            }
            let pages = [scan("Synthetic scanned page"), scan(nil)]
            return UIGraphicsPDFRenderer(bounds: bounds).pdfData { renderer in
                for page in pages {
                    renderer.beginPage()
                    page.draw(in: bounds)
                }
            }
        }
    #endif
}
