import CoreGraphics
import Foundation
import ImageIO
@testable import Orot
import UniformTypeIdentifiers
import XCTest

/// Bridge values for meal photo imports. Every image is drawn in the test; no personal photo is used.
final class MealPhotoImporterTests: XCTestCase {
    func testRejectedOriginalsBecomeClosedReasonsAndWriteNoFiles() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let importer = MealPhotoImporter(store: MealPhotoFileStore(rootDirectory: root))
        XCTAssertEqual(importer.importOriginal(Data()) as NSDictionary, ["status": "failed", "reason": "unsupported"])
        XCTAssertEqual(importer.importOriginal(Data("not an image".utf8)) as NSDictionary, ["status": "failed", "reason": "unsupported"])
        let oversized = Data(count: MealPhotoProcessor.maxSourceBytes + 1)
        XCTAssertEqual(importer.importOriginal(oversized) as NSDictionary, ["status": "failed", "reason": "too_large"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.path))
    }

    func testStorageAndProtectionFailuresMapToTheirOwnStates() {
        XCTAssertEqual(MealPhotoImporter.reason(for: MealPhotoFileStoreFailure.fileProtectionUnavailable), .protectionUnavailable)
        XCTAssertEqual(MealPhotoImporter.reason(for: CocoaError(.fileWriteOutOfSpace)), .storageFull)
        XCTAssertEqual(MealPhotoImporter.reason(for: POSIXError(.ENOSPC)), .storageFull)
        XCTAssertEqual(MealPhotoImporter.reason(for: MealPhotoFileStoreFailure.cleanupFailed), .failed)
        XCTAssertEqual(MealPhotoImporter.errorCode(for: MealPhotoFileStoreFailure.fileProtectionUnavailable), "MEAL_PHOTO_PROTECTION_UNAVAILABLE")
        XCTAssertEqual(MealPhotoImporter.errorCode(for: MealPhotoFileStoreFailure.fileMissing), "MEAL_PHOTO_MISSING")
        XCTAssertEqual(MealPhotoImporter.errorCode(for: CocoaError(.fileWriteOutOfSpace)), "MEAL_PHOTO_STORAGE_FULL")
    }

    func testStoredImportReturnsOnlyIdHashSizeAndCaptureFields() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MealPhotoFileStore(rootDirectory: root)
        let id = UUID().uuidString.lowercased()
        var importer = MealPhotoImporter(store: store)
        importer.makeIdentifier = { id }
        let result = importer.importOriginal(try syntheticJPEG())
        XCTAssertEqual(Set(result.keys), ["status", "id", "contentHash", "width", "height", "capturedLocalDateTime", "capturedOffsetMinutes"])
        XCTAssertEqual(result["status"] as? String, "stored")
        XCTAssertEqual(result["id"] as? String, id)
        XCTAssertEqual(result["width"] as? Int, 640)
        XCTAssertEqual(result["capturedLocalDateTime"] as? String, "2026-12-07T12:34:10")
        XCTAssertTrue(result["capturedOffsetMinutes"] is NSNull)
        XCTAssertTrue(FileManager.default.fileExists(atPath: try store.existingFileURL(id, .thumbnail).path))
    }

    private func syntheticJPEG() throws -> Data {
        let context = try XCTUnwrap(CGContext(
            data: nil, width: 640, height: 480, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ))
        context.setFillColor(red: 0.2, green: 0.6, blue: 0.3, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 640, height: 480))
        let output = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil))
        let metadata = [kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:12:07 12:34:10"]]
        CGImageDestinationAddImage(destination, try XCTUnwrap(context.makeImage()), metadata as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return output as Data
    }

    private func temporaryRoot() -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("meal-photo-import-\(UUID().uuidString)", isDirectory: true)
    }
}
