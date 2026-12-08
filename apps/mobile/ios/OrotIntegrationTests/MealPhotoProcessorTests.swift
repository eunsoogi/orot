import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
@testable import Orot
import UniformTypeIdentifiers
import XCTest

/// Synthetic-image checks for meal photo rendering, duplicate hashing, and capture-time
/// parsing. No personal photo is used; every input is drawn in the test.
final class MealPhotoProcessorTests: XCTestCase {
    func testRendersBoundedCopiesWithoutLocationOrExifAndHashesOriginalBytes() throws {
        let original = try syntheticImage(width: 3000, height: 1500, type: .jpeg, metadata: [
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 37.5,
                kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 127.0,
                kCGImagePropertyGPSLongitudeRef: "E",
            ],
            kCGImagePropertyExifDictionary: [
                kCGImagePropertyExifDateTimeOriginal: "2026:12:07 12:34:10",
                kCGImagePropertyExifOffsetTimeOriginal: "+09:00",
            ],
        ])
        let result = try MealPhotoProcessor.process(original)
        XCTAssertEqual(result.width, 2048)
        XCTAssertEqual(result.height, 1024)
        XCTAssertEqual(result.capturedLocalDateTime, "2026-12-07T12:34:10")
        XCTAssertEqual(result.capturedOffsetMinutes, 540)
        let digest = SHA256.hash(data: original).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(result.contentHash, "sha256:" + digest)
        XCTAssertEqual(try MealPhotoProcessor.process(original).contentHash, result.contentHash)
        for (data, longest) in [(result.display, 2048), (result.thumbnail, 512)] {
            let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
            XCTAssertEqual(CGImageSourceGetType(source) as String?, UTType.jpeg.identifier)
            let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
            let width = try XCTUnwrap(properties[kCGImagePropertyPixelWidth] as? Int)
            let height = try XCTUnwrap(properties[kCGImagePropertyPixelHeight] as? Int)
            XCTAssertEqual(max(width, height), longest)
            XCTAssertNil(properties[kCGImagePropertyGPSDictionary])
            let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
            XCTAssertNil(exif?[kCGImagePropertyExifDateTimeOriginal])
            XCTAssertNil(exif?[kCGImagePropertyExifOffsetTimeOriginal])
        }
    }

    func testMissingOrMalformedCaptureTimeIsUnknown() throws {
        let png = try MealPhotoProcessor.process(syntheticImage(width: 40, height: 30, type: .png, metadata: [:]))
        XCTAssertNil(png.capturedLocalDateTime)
        XCTAssertNil(png.capturedOffsetMinutes)
        XCTAssertEqual(png.width, 40)
        XCTAssertEqual(png.height, 30)
        XCTAssertNil(MealPhotoProcessor.parseCaptureDateTime("2026:02:30 12:00:00"))
        XCTAssertNil(MealPhotoProcessor.parseCaptureDateTime("2026:12:07 24:00:00"))
        XCTAssertNil(MealPhotoProcessor.parseCaptureDateTime("2026-12-07 12:00:00"))
        XCTAssertNil(MealPhotoProcessor.parseCaptureDateTime(42))
        XCTAssertEqual(MealPhotoProcessor.parseCaptureDateTime("2024:02:29 23:59:59"), "2024-02-29T23:59:59")
        XCTAssertEqual(MealPhotoProcessor.parseOffsetMinutes("-03:30"), -210)
        XCTAssertEqual(MealPhotoProcessor.parseOffsetMinutes("+00:00"), 0)
        XCTAssertNil(MealPhotoProcessor.parseOffsetMinutes("+9"))
        XCTAssertNil(MealPhotoProcessor.parseOffsetMinutes("+09:60"))
        XCTAssertNil(MealPhotoProcessor.parseOffsetMinutes("+15:00"))
    }

    func testRejectsEmptyMalformedOversizedUnsupportedAndAnimatedInput() throws {
        XCTAssertThrowsError(try MealPhotoProcessor.process(Data()))
        XCTAssertThrowsError(try MealPhotoProcessor.process(Data([0xFF, 0xD8])))
        XCTAssertThrowsError(try MealPhotoProcessor.process(Data(count: MealPhotoProcessor.maxSourceBytes + 1))) {
            XCTAssertEqual($0 as? MealPhotoProcessor.Failure, .tooLarge)
        }
        let tiff = try syntheticImage(width: 20, height: 20, type: .tiff, metadata: [:])
        XCTAssertThrowsError(try MealPhotoProcessor.process(tiff))
        let animated = try syntheticImage(width: 20, height: 20, type: .gif, metadata: [:], frames: 2)
        XCTAssertThrowsError(try MealPhotoProcessor.process(animated))
    }

    private func syntheticImage(
        width: Int,
        height: Int,
        type: UTType,
        metadata: [CFString: Any],
        frames: Int = 1,
    ) throws -> Data {
        let context = try XCTUnwrap(CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ))
        context.setFillColor(red: 0.9, green: 0.5, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let image = try XCTUnwrap(context.makeImage())
        let output = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(output, type.identifier as CFString, frames, nil))
        for _ in 0 ..< frames {
            CGImageDestinationAddImage(destination, image, metadata as CFDictionary)
        }
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return output as Data
    }
}
