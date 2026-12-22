import Foundation
import React

/// Converts internal document failures into stable, privacy-safe React Native errors.
enum MedicalDocumentImportErrorMapper {
    static func reject(_ reject: RCTPromiseRejectBlock, error: Error) {
        if case let .unreadablePDFPages(pages) = error as? MedicalDocumentExtractionFailure {
            // Page numbers are the only detail sent with the error; recognized text never is.
            let detail = NSError(
                domain: "MedicalDocumentImport",
                code: 0,
                userInfo: ["unreadablePageNumbers": pages],
            )
            reject("PDF_PAGES_UNREADABLE", "Some document pages could not be read.", detail)
        } else if let failure = error as? MedicalDocumentExtractionFailure {
            reject(failure.code, "The selected document could not be read.", nil)
        } else if let failure = error as? MedicalDocumentFileStoreFailure {
            switch failure {
            case .fileProtectionUnavailable:
                reject("FILE_PROTECTION_UNAVAILABLE", "Protected document storage is unavailable.", nil)
            case .cleanupFailed:
                reject("CLEANUP_FAILED", "The document file could not be safely removed.", nil)
            case .originalMissing:
                reject("ORIGINAL_MISSING", "The saved original photo is missing.", nil)
            case .originalUnavailable:
                reject("ORIGINAL_UNAVAILABLE", "The protected original photo is temporarily unavailable.", nil)
            case .unsupportedOriginal:
                reject("UNSUPPORTED_ORIGINAL", "The saved original is not a supported photo.", nil)
            case .corruptOriginal:
                reject("CORRUPT_ORIGINAL", "The saved original photo could not be verified.", nil)
            case .incarnationMismatch, .staleReceipt:
                reject("STALE_DOCUMENT", "The document file no longer matches the selected item.", nil)
            case .directoryUnavailable, .invalidIdentifier:
                reject("IMPORT_FAILED", "The document file operation could not be completed.", nil)
            }
        } else {
            reject("IMPORT_FAILED", "The selected document could not be imported.", nil)
        }
    }
}
