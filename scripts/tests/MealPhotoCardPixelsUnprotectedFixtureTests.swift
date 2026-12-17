import CoreGraphics
import Darwin
import Foundation
@testable import NativeSwiftRegressions
import XCTest

final class MealPhotoCardPixelsUnprotectedFixtureTests: XCTestCase {
    /// Exercise the shipping read path even when the CI volume cannot store protected files.
    /// This seeds only synthetic read fixtures; it does not attest file protection or store writes.
    func testStockImageIODecodesExactStampAndReusesOnlyAdmittedPixels() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }

        let store = MealPhotoFileStore(rootDirectory: root)
        let id = UUID().uuidString.lowercased()
        let stamp = "synthetic-card-stamp"
        let scope = "synthetic-cache-scope"
        let rendition = MealPhotoCardPixels.rendition
        let jpeg = try MealPhotoStampFixtures.jpeg(width: 800, height: 600, white: 0.32)
        let display = root.appendingPathComponent(id + MealPhotoFileStore.Variant.display.suffix)
        let card = root.appendingPathComponent(id + MealPhotoFileStore.Variant.cardStamp.suffix)
        try jpeg.write(to: display)
        try jpeg.write(to: card)
        let keyBytes = Data(stamp.utf8)
        let attached = keyBytes.withUnsafeBytes { buffer in
            setxattr(card.path, MealPhotoFileStore.stampKeyAttribute, buffer.baseAddress, buffer.count, 0, 0)
        }
        guard attached == 0 else { return XCTFail("Unable to seed the synthetic stamp xattr.") }

        var cache = MealPhotoCardPixelCache<CGImage>()
        var visible: CGImage?
        func admit(permitsDiskDecode: Bool) -> MealPhotoCardPixelCache<CGImage>.Admission {
            cache.admit(
                id: id, rendition: rendition, stamp: stamp, scope: scope, permitsDiskDecode: permitsDiskDecode,
            ) { visible = $0 }
        }

        guard case .cacheMiss = admit(permitsDiskDecode: false) else {
            return XCTFail("An unmeasured miss must not create a decode ticket.")
        }
        XCTAssertNil(visible)
        XCTAssertEqual(cache.retainedBytes, 0)
        XCTAssertNil(MealPhotoCardPixels.decode(store: store, id: id, stamp: "wrong-stamp"))
        guard case let .decode(ticket) = admit(permitsDiskDecode: true) else {
            return XCTFail("A measured miss must create a decode ticket.")
        }
        let pressure = try XCTUnwrap(cache.prepare(ticket))
        let output = try XCTUnwrap(MealPhotoCardPixels.decode(store: store, id: id, stamp: stamp))
        XCTAssertEqual(output.0.width, 800)
        XCTAssertEqual(output.0.height, 600)
        XCTAssertEqual(output.1, output.0.bytesPerRow * output.0.height)

        let checked = cache.settle(
            ticket, pressure: pressure, id: id, rendition: rendition, stamp: stamp, scope: scope, output: output,
        ) { visible = $0 }
        XCTAssertEqual(checked, .current)
        XCTAssertEqual(cache.retainedBytes, output.1)
        guard case let .warmed(warmed) = admit(permitsDiskDecode: false) else {
            return XCTFail("The exact cache-only revisit must return the measured image.")
        }
        XCTAssertTrue(warmed === output.0)
        XCTAssertTrue(visible === output.0)

        cache.trim()
        guard case let .decode(pending) = admit(permitsDiskDecode: true) else {
            return XCTFail("Trimming must remove the cache hit without clearing the visible image.")
        }
        let pendingPressure = try XCTUnwrap(cache.prepare(pending))
        let mutation = cache.beginMutation(.touch([id]))
        let retired = cache.settle(
            pending, pressure: pendingPressure, id: id, rendition: rendition, stamp: stamp, scope: scope, output: output,
        ) { _ in XCTFail("A retired ticket must never assign pixels.") }
        XCTAssertEqual(retired, .retired)
        XCTAssertEqual(cache.retainedBytes, 0)
        guard case .cacheMiss = admit(permitsDiskDecode: true) else {
            return XCTFail("A mutation must prevent even measured admission for the source.")
        }
        try FileManager.default.removeItem(at: display)
        XCTAssertNil(MealPhotoCardPixels.decode(store: store, id: id, stamp: stamp))
        cache.endMutation(mutation)
        XCTAssertTrue(visible === output.0, "The cache does not own a previously assigned image.")
    }
}
