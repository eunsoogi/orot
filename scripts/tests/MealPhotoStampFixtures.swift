import CoreGraphics
import Foundation
import ImageIO
@testable import NativeSwiftRegressions
import UniformTypeIdentifiers
import XCTest

/// Synthetic images and host probes for `MealPhotoStampTests`; no user photo is ever read.
enum MealPhotoStampFixtures {
    /// True when this host can apply and read back what the shipping store requires: complete
    /// file protection and a stamped copy's backup exclusion. CI Mac hosts without file
    /// protection and sandboxed shells that never report the exclusion skip the store tests;
    /// the protected-store iOS integration test covers the same file phases there.
    static func hostSupportsProtectedMealPhotoStore() -> Bool {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-capability-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MealPhotoFileStore(rootDirectory: root)
        guard let directory = try? store.directory() else { return false }
        let probe = directory.appendingPathComponent("probe")
        guard (try? Data("probe".utf8).write(to: probe)) != nil else { return false }
        return (try? store.protect(probe, excludedFromBackup: true)) != nil
    }

    /// Literal file names from releases before immediate meal deletion.
    static func moveToLegacyPending(_ store: MealPhotoFileStore, id: String, variants: [MealPhotoFileStore.Variant]) throws {
        for variant in variants {
            let original = try store.existingFileURL(id, variant)
            let pending = original.deletingLastPathComponent().appendingPathComponent(".pending-delete-" + original.lastPathComponent)
            try FileManager.default.moveItem(at: original, to: pending)
        }
    }

    static func jpeg(width: Int, height: Int, white: CGFloat) throws -> Data {
        let context = try XCTUnwrap(CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ))
        context.setFillColor(CGColor(srgbRed: white, green: white, blue: white, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let output = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil))
        try CGImageDestinationAddImage(destination, XCTUnwrap(context.makeImage()), nil)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return output as Data
    }

    /// Luminance lookup with a top-left origin, in 0...1.
    static func luminance(_ jpeg: Data) throws -> (Int, Int) -> CGFloat {
        let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let width = image.width
        let height = image.height
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(
            data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return { x, y in
            let offset = (y * width + x) * 4
            return (CGFloat(bytes[offset]) + CGFloat(bytes[offset + 1]) + CGFloat(bytes[offset + 2])) / (3 * 255)
        }
    }
}
