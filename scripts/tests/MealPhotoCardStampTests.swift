import CoreGraphics
import Foundation
import ImageIO
@testable import NativeSwiftRegressions
import XCTest

final class MealPhotoCardStampTests: XCTestCase {
    private let text = "09:05\n2026년 12월 14일"
    private let key = "synthetic-date-and-language-revision"

    func testCardPixelsUseCoverAtThreeXAndTheSameTwoLineStamp() throws {
        for (width, height) in [(2048, 1536), (2048, 1152), (1536, 2048), (800, 600)] {
            let clean = try MealPhotoStampFixtures.jpeg(width: width, height: height, white: 0.10)
            let full = try timed("full_prepare") { try MealPhotoStamper.stamp(clean, text: text) }
            let card = try timed("card_prepare") { try MealPhotoStamper.stamp(clean, text: text, card: true) }
            let fullSize = try timed("full_image_decode") { try decodedSize(full) }
            let cardSize = try timed("card_image_decode") { try decodedSize(card) }
            XCTAssertEqual(fullSize, [width, height])
            XCTAssertGreaterThanOrEqual(cardSize[0], min(width, 1320))
            XCTAssertGreaterThanOrEqual(cardSize[1], min(height, 990))
            XCTAssertLessThanOrEqual(cardSize[0], width)
            XCTAssertLessThanOrEqual(cardSize[1], height)
            XCTAssertEqual(cardSize.max(), MealPhotoStamper.cardLongestEdge(width: width, height: height))
            if width == 800 {
                XCTAssertEqual(card, full)
            }
            try assertCenteredLines(full, size: fullSize)
            try assertCenteredLines(card, size: cardSize)
        }
    }

    func testCachedCardBypassesHeldColdRenderAndTheFullExportStaysUnchanged() throws {
        try XCTSkipUnless(MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore())
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MealPhotoFileStore(rootDirectory: root)
        let cold = UUID().uuidString.lowercased(), warm = UUID().uuidString.lowercased()
        let image = try MealPhotoStampFixtures.jpeg(width: 2048, height: 1536, white: 0.10)
        for id in [cold, warm] {
            try store.store(display: image, thumbnail: Data([1]), id: id)
        }
        let cardBytes = try MealPhotoStamper.stamp(image, text: text, card: true)
        let warmURL = try store.writeStamped(cardBytes, id: warm, key: key, variant: .cardStamp)
        XCTAssertTrue(warmURL.lastPathComponent.hasSuffix(".card-stamp.jpg"))
        XCTAssertEqual(try warmURL.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertNil(try store.freshStampedFileURL(warm, key: "different-language", variant: .cardStamp))

        let started = expectation(description: "cold renderer held")
        let fast = expectation(description: "warm card before aggregate finishes")
        let done = expectation(description: "batch done")
        let release = DispatchSemaphore(value: 0)
        let batch = MealPhotoCardBatch { source, message in
            started.fulfill()
            XCTAssertEqual(release.wait(timeout: .now() + 5), .success)
            return try MealPhotoStamper.stamp(source, text: message, card: true)
        }
        var seen: [String] = []
        let start = DispatchTime.now().uptimeNanoseconds
        batch.prepare(
            [cold, warm].map { ["id": $0, "key": key, "text": text] },
            store: store,
            writer: DispatchQueue(label: "synthetic-meal-card-writer"),
            emit: { id, outcome in
                seen.append(id)
                if id == warm {
                    XCTAssertEqual(outcome, .ready(warmURL))
                    print("MEAL_PHOTO_TIMING synthetic warm_card_publish_ms=\(Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000)")
                    fast.fulfill()
                }
            },
            finished: { done.fulfill() },
        )
        wait(for: [started, fast], timeout: 4)
        XCTAssertEqual(seen, [warm])
        release.signal()
        wait(for: [done], timeout: 5)
        XCTAssertEqual(seen, [warm, cold])

        guard case let .ready(full) = store.ensureStamped(warm, text: text, key: key) else {
            return XCTFail("full-size detail/export stamp missing")
        }
        let fullBytes = try Data(contentsOf: full)
        XCTAssertEqual(try decodedSize(fullBytes), [2048, 1536])
        XCTAssertNotEqual(full, warmURL)
        let request = MealPhotoExportFiles.beginRequest()
        let export = try MealPhotoExportFiles.copy([(full, "orot-meal-20261214-0905-1.jpg")], request: request)
        defer { try? MealPhotoExportFiles.finish(export.directory) }
        XCTAssertEqual(try Data(contentsOf: export.files[0]), fullBytes)
        XCTAssertEqual(try store.freshStampedFileURL(warm, key: key, variant: .cardStamp), warmURL)
        XCTAssertEqual(try Data(contentsOf: warmURL), cardBytes)

        try MealPhotoStampFixtures.moveToLegacyPending(store, id: warm, variants: [.display, .thumbnail, .stamped, .cardStamp])
        XCTAssertNil(try store.freshStampedFileURL(warm, key: key, variant: .cardStamp))
        try store.reconcile(retainedIDs: [warm, cold])
        XCTAssertEqual(try store.freshStampedFileURL(warm, key: key, variant: .cardStamp), warmURL)
        XCTAssertEqual(try Data(contentsOf: warmURL), cardBytes)
        try store.discard(warm)
        try store.discard(warm)
        XCTAssertFalse(FileManager.default.fileExists(atPath: warmURL.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: full.path))
    }

    private func decodedSize(_ jpeg: Data) throws -> [Int] {
        let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary))
        return [image.width, image.height]
    }

    private func assertCenteredLines(_ jpeg: Data, size: [Int]) throws {
        let pixels = try MealPhotoStampFixtures.luminance(jpeg)
        let width = size[0], height = size[1]
        let rows = (height / 4 ..< height * 3 / 4).filter { row in
            (width / 4 ..< width * 3 / 4).lazy.filter { pixels($0, row) > 0.70 }.prefix(4).count == 4
        }
        let first = try XCTUnwrap(rows.first), last = try XCTUnwrap(rows.last)
        XCTAssertLessThan(abs(first + last - height), height / 10)
        XCTAssertTrue(zip(rows, rows.dropFirst()).contains { $1 - $0 > 2 })
    }

    private func timed<T>(_ phase: String, _ run: () throws -> T) rethrows -> T {
        let start = DispatchTime.now().uptimeNanoseconds
        defer { print("MEAL_PHOTO_TIMING synthetic \(phase)_ms=\(Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000)") }
        return try run()
    }
}
