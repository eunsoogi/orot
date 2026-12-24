import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Prepares the files of one export with the shipping code: stamps every photo and copies it
/// under its export name. The share sheet receives only the file URLs and is not part of this.
final class MealPhotoExportMemoryTests: XCTestCase {
    func testOneExportOfOneHundredPhotosNeedsNoMoreMemoryThanTwenty() throws {
        try XCTSkipUnless(MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore(), "host lacks protected files")
        let photo = try MealPhotoProcessor.process(MealPhotoMemorySupport.noisyJPEG(width: 4032, height: 3024))
        // The first pass fills image and allocator caches, so both measured passes start alike.
        _ = try export(3, photo: photo)
        let twenty = try export(20, photo: photo)
        let hundred = try export(100, photo: photo)
        print("MEAL_PHOTO_EXPORT_MEMORY display_mb=\(MealPhotoMemorySupport.megabytes(UInt64(photo.display.count))) "
            + "peak20_mb=\(MealPhotoMemorySupport.megabytes(twenty.peak)) peak100_mb=\(MealPhotoMemorySupport.megabytes(hundred.peak)) "
            + "files100_mb=\(MealPhotoMemorySupport.megabytes(hundred.bytes))")
        // Holding ten more photos would exceed this.
        XCTAssertLessThan(hundred.peak, twenty.peak + UInt64(photo.display.count) * 10)
    }

    private func export(
        _ count: Int,
        photo: MealPhotoProcessingResult,
    ) throws -> (peak: UInt64, bytes: UInt64) {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("meal-photo-export-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MealPhotoFileStore(rootDirectory: root)
        let items: [[String: Any]] = try (1 ... count).map { index in
            let id = UUID().uuidString.lowercased()
            try store.store(display: photo.display, thumbnail: photo.thumbnail, id: id)
            return ["id": id, "text": "12:00\n2026년 12월 7일", "key": id, "name": "orot-meal-20261207-1200-\(index).jpg"]
        }
        let sampler = FootprintSampler()
        let request = MealPhotoExportFiles.beginRequest()
        let prepared = try MealPhotoExportFiles.stampedSources(items, store: store, request: request)
        let copy = try MealPhotoExportFiles.copy(prepared.sources, request: request)
        let peak = sampler.finish()
        defer { try? MealPhotoExportFiles.finish(copy.directory) }
        XCTAssertEqual(prepared.missing, 0)
        XCTAssertEqual(copy.files.map(\.lastPathComponent), items.compactMap { $0["name"] as? String })
        let bytes = try copy.files.reduce(UInt64(0)) { sum, file in
            try sum + UInt64(file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
        }
        return (peak, bytes)
    }
}
