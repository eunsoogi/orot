import CoreGraphics
import Foundation
import ImageIO
@testable import NativeSwiftRegressions
import UniformTypeIdentifiers
import XCTest

/// Host regressions for bounded-concurrency classification thumbnail preparation:
/// order preservation, concurrency cap, metadata-free 512px output, and cancellation.
final class MealPhotoDayPreviewBatchTests: XCTestCase {
    func testPrepareBoundedPreservesOrderStripsMetadataAndRespectsConcurrencyCap() throws {
        let originals = try (0 ..< 12).map { index in
            try syntheticJPEG(width: 1200 + index * 10, height: 900)
        }
        let lock = NSLock()
        var active = 0
        var maxActive = 0

        let outputs = MealPhotoProcessor.prepareBounded(
            Array(originals.enumerated()),
            maxConcurrency: 4,
        ) { index, data -> (Int, Data)? in
            lock.lock()
            active += 1
            if active > maxActive {
                maxActive = active
            }
            lock.unlock()
            defer {
                lock.lock()
                active -= 1
                lock.unlock()
            }
            // Stagger work so earlier items finish after later ones, verifying ordering.
            Thread.sleep(forTimeInterval: index % 2 == 0 ? 0.015 : 0.002)
            guard let jpeg = try? MealPhotoProcessor.classificationThumbnail(data) else { return nil }
            return (index, jpeg)
        }

        XCTAssertEqual(outputs.map(\.0), Array(0 ..< 12))
        XCTAssertLessThanOrEqual(maxActive, 4)
        XCTAssertGreaterThan(maxActive, 1)
        for (_, jpeg) in outputs {
            let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
            XCTAssertEqual(CGImageSourceGetType(source) as String?, UTType.jpeg.identifier)
            let props = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
            let width = try XCTUnwrap(props[kCGImagePropertyPixelWidth] as? Int)
            let height = try XCTUnwrap(props[kCGImagePropertyPixelHeight] as? Int)
            XCTAssertEqual(max(width, height), MealPhotoProcessor.thumbnailLongestEdge)
            XCTAssertNil(props[kCGImagePropertyGPSDictionary])
            let exif = props[kCGImagePropertyExifDictionary] as? [CFString: Any]
            XCTAssertNil(exif?[kCGImagePropertyExifDateTimeOriginal])
        }
    }

    func testPrepareBoundedStopsPromptlyWhenCancelled() {
        let lock = NSLock()
        var cancelled = false
        var started = 0

        let outputs = MealPhotoProcessor.prepareBounded(
            Array(0 ..< 40),
            maxConcurrency: 2,
            isCancelled: {
                lock.lock()
                defer { lock.unlock() }
                return cancelled
            },
        ) { value -> Int? in
            lock.lock()
            started += 1
            if started >= 2 {
                cancelled = true
            }
            lock.unlock()
            Thread.sleep(forTimeInterval: 0.01)
            return value
        }

        XCTAssertTrue(outputs.isEmpty)
        XCTAssertLessThan(started, 10)
    }

    private func syntheticJPEG(width: Int, height: Int) throws -> Data {
        let context = try XCTUnwrap(CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ))
        context.setFillColor(red: 0.85, green: 0.45, blue: 0.15, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let image = try XCTUnwrap(context.makeImage())
        let output = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil))
        let metadata: [CFString: Any] = [
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 37.5,
                kCGImagePropertyGPSLatitudeRef: "N",
            ],
            kCGImagePropertyExifDictionary: [
                kCGImagePropertyExifDateTimeOriginal: "2026:12:07 12:34:10",
            ],
        ]
        CGImageDestinationAddImage(destination, image, metadata as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return output as Data
    }
}
