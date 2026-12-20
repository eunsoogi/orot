import CoreGraphics
import Foundation
@testable import NativeSwiftRegressions
import XCTest

final class MealPhotoCardPixelsTests: XCTestCase {
    func testCardCacheDecodesOnlyOnMeasuredMissAndNeverDuringMutation() throws {
        try XCTSkipUnless(MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore())
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MealPhotoFileStore(rootDirectory: root)
        let id = UUID().uuidString.lowercased()
        let other = UUID().uuidString.lowercased()
        let firstStamp = "synthetic-initial-stamp"
        let nextStamp = "synthetic-edited-stamp"
        let scope = "synthetic-active-route"
        let rendition = MealPhotoCardPixels.rendition
        let jpeg = try MealPhotoStampFixtures.jpeg(width: 800, height: 600, white: 0.12)
        try store.store(display: jpeg, thumbnail: jpeg, id: id)
        try store.store(display: jpeg, thumbnail: jpeg, id: other)
        _ = try store.writeStamped(jpeg, id: id, key: firstStamp, variant: .cardStamp)
        _ = try store.writeStamped(jpeg, id: other, key: firstStamp, variant: .cardStamp)

        var cache = MealPhotoCardPixelCache<CGImage>()
        var visible: CGImage?
        var decodeCalls = 0
        func decode(_ source: String, _ stamp: String) -> (CGImage, Int)? {
            decodeCalls += 1
            return MealPhotoCardPixels.decode(store: store, id: source, stamp: stamp)
        }
        func candidate(
            _ source: String,
            _ stamp: String,
            measured: Bool,
            namespace: String? = nil,
        ) -> MealPhotoCardPixelCache<CGImage>.Admission {
            cache.admit(
                id: source, rendition: rendition, stamp: stamp, scope: namespace ?? scope,
                permitsDiskDecode: measured,
            ) { visible = $0 }
        }
        func prepare(_ source: String, _ stamp: String) throws -> (UUID, UInt64, (CGImage, Int)) {
            guard case let .decode(ticket) = candidate(source, stamp, measured: true) else {
                XCTFail("A measured cache miss must return one cold ticket")
                throw CocoaError(.fileReadUnknown)
            }
            let pressure = try XCTUnwrap(cache.prepare(ticket))
            return try (ticket, pressure, XCTUnwrap(decode(source, stamp)))
        }
        func settle(_ source: String, _ stamp: String, _ op: (UUID, UInt64, (CGImage, Int))) -> MealPhotoCardReadAuthority.Check {
            cache.settle(
                op.0, pressure: op.1, id: source, rendition: rendition, stamp: stamp,
                scope: scope, output: op.2,
            ) { visible = $0 }
        }
        func expectMiss(_ source: String, _ stamp: String, namespace: String? = nil) {
            if case .cacheMiss = candidate(source, stamp, measured: false, namespace: namespace) {
                return
            }
            XCTFail("Cache-only request must be silent without exact owned pixels")
        }

        expectMiss(id, firstStamp)
        XCTAssertEqual(decodeCalls, 0)
        let first = try prepare(id, firstStamp)
        XCTAssertEqual(settle(id, firstStamp, first), .current)
        let expected = try XCTUnwrap(visible)
        guard case let .warmed(reused) = candidate(id, firstStamp, measured: false) else {
            return XCTFail("Date revisit must return the same cached CGImage")
        }
        XCTAssertTrue(reused === expected)
        XCTAssertEqual(decodeCalls, 1)
        XCTAssertGreaterThan(cache.retainedBytes, 0)
        XCTAssertLessThanOrEqual(cache.retainedBytes, 32 * 1024 * 1024)
        expectMiss(id, nextStamp)
        expectMiss(id, firstStamp, namespace: "synthetic-retired-route")

        let pressureRead = try prepare(other, firstStamp)
        cache.trim()
        XCTAssertTrue(visible === expected)
        XCTAssertEqual(cache.retainedBytes, 0)
        XCTAssertEqual(settle(other, firstStamp, pressureRead), .current)
        expectMiss(other, firstStamp)
        XCTAssertEqual(decodeCalls, 2)

        let oldPending = try prepare(id, firstStamp)
        let token = cache.beginMutation(.touch([id]))
        try store.stage(id)
        expectMiss(id, firstStamp)
        XCTAssertEqual(settle(id, firstStamp, oldPending), .retired)
        try store.restore(id)
        _ = try store.writeStamped(jpeg, id: id, key: nextStamp, variant: .cardStamp)
        cache.endMutation(token)
        expectMiss(id, firstStamp)
        expectMiss(id, nextStamp)
        XCTAssertEqual(decodeCalls, 3)
        let edited = try prepare(id, nextStamp)
        XCTAssertEqual(settle(id, nextStamp, edited), .current)
        guard case .warmed = candidate(id, nextStamp, measured: false) else {
            return XCTFail("Only the edited exact stamp is warm")
        }
        expectMiss(id, firstStamp)
        XCTAssertEqual(decodeCalls, 4)

        cache.retireAll()
        expectMiss(id, nextStamp)
        XCTAssertEqual(cache.retainedBytes, 0)
        XCTAssertEqual(decodeCalls, 4)
    }
}
