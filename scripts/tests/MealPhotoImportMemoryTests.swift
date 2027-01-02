import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Album imports with the shipping importer and synthetic photos: one original in memory at a
/// time for any number of photos, failures kept in their place, and nothing left after the
/// owner goes away. Hosts without file protection still load and decode every photo; there the
/// store refuses the files, so only the checks on stored files are skipped.
final class MealPhotoImportMemoryTests: XCTestCase {
    private let queue = DispatchQueue(label: "orot.meal-photo.import-test")

    func testPeakMemoryDoesNotGrowFromTenToOneHundredPhotos() throws {
        let photo = try MealPhotoMemorySupport.noisyJPEG(width: 4032, height: 3024)
        // The first pass fills image and allocator caches, so both measured passes start alike.
        _ = try importPhotos(3, photo: photo)
        let ten = try importPhotos(10, photo: photo)
        let hundred = try importPhotos(100, photo: photo)
        print("MEAL_PHOTO_IMPORT_MEMORY original_mb=\(MealPhotoMemorySupport.megabytes(UInt64(photo.count))) "
            + "peak10_mb=\(MealPhotoMemorySupport.megabytes(ten.peak)) peak100_mb=\(MealPhotoMemorySupport.megabytes(hundred.peak)) "
            + "originals10=\(ten.originals) originals100=\(hundred.originals)")
        XCTAssertEqual(ten.originals, 1)
        XCTAssertEqual(hundred.originals, 1)
        // Holding even ten more originals would exceed this.
        XCTAssertLessThan(hundred.peak, ten.peak + UInt64(photo.count) * 10)
    }

    func testFailuresKeepTheirPlaceAndOtherPhotosAreStored() throws {
        try XCTSkipUnless(MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore(), "host lacks protected files")
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let photo = try MealPhotoStampFixtures.jpeg(width: 640, height: 480, white: 0.5)
        let loaders: [MealPhotoOriginalLoader] = [{ $0(photo); return nil }, { $0(nil); return nil }, { $0(photo); return nil }, { $0(Data("text".utf8)); return nil }]
        var progress: [Int] = []
        let results = run(MealPhotoImporter(store: MealPhotoFileStore(rootDirectory: root)), loaders, onProgress: { progress.append($0) })
        // A failed photo is done too, so the count always reaches the total.
        XCTAssertEqual(progress, [0, 1, 2, 3, 4])
        XCTAssertEqual(results.map { $0["status"] as? String }, ["stored", "failed", "stored", "failed"])
        XCTAssertEqual(results.compactMap { $0["reason"] as? String }, ["read_failed", "unsupported"])
    }

    func testAnOwnerThatGoesAwayStopsLoadingAndLeavesNoFiles() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let photo = try MealPhotoStampFixtures.jpeg(width: 640, height: 480, white: 0.5)
        var loaded = 0
        let loaders = [MealPhotoOriginalLoader](repeating: { loaded += 1; $0(photo); return nil }, count: 5)
        let store = MealPhotoFileStore(rootDirectory: root)
        XCTAssertEqual(run(MealPhotoImporter(store: store), loaders, isCurrent: { loaded < 2 }).count, 0)
        XCTAssertEqual(loaded, 2)
        XCTAssertEqual((try? FileManager.default.contentsOfDirectory(atPath: root.path))?.filter { $0.hasSuffix(".jpg") } ?? [], [])
    }

    func testOnlyFailedPickerProvidersCanBeRetriedAndReleased() throws {
        let owner = MealAlbumRetrySelection()
        var reads = [0, 0, 0]
        let originals = reads.indices.map { index -> MealPhotoOriginalLoader in
            { loaded in reads[index] += 1; loaded(nil); return nil }
        }
        let initial = owner.retainFailures([
            ["status": "stored"], ["status": "failed", "reason": "read_failed"], ["status": "stored"],
        ], originals: originals)
        XCTAssertNil(initial[0]["retryId"])
        XCTAssertNil(initial[2]["retryId"])
        XCTAssertEqual(initial[1]["position"] as? Int, 2)
        let id = try XCTUnwrap(initial[1]["retryId"] as? String)
        let batch = try XCTUnwrap(owner.begin([id]))
        XCTAssertNil(owner.begin([id]))
        _ = batch[0].loader { _ in }
        XCTAssertEqual(reads, [0, 1, 0])
        let failed = owner.finish(batch, results: [["status": "failed", "reason": "read_failed"]])
        XCTAssertEqual(failed[0]["retryId"] as? String, id)
        let again = try XCTUnwrap(owner.begin([id]))
        owner.release([id])
        XCTAssertFalse(owner.current(again))
        XCTAssertTrue(owner.finish(again, results: []).isEmpty)
        XCTAssertNil(owner.begin([id]))
        let recovered = owner.retainFailures([["status": "failed", "reason": "read_failed"]], originals: [originals[1]])
        let recoveredID = try XCTUnwrap(recovered[0]["retryId"] as? String)
        let successful = try XCTUnwrap(owner.begin([recoveredID]))
        XCTAssertEqual(owner.finish(successful, results: [["status": "stored"]])[0]["status"] as? String, "stored")
        owner.release([recoveredID]) // exact accepted-result acknowledgement
        XCTAssertNil(owner.begin([recoveredID]))
    }

    func testReleaseWhileReadingSecondRetryDiscardsFirstAndDoesNotStoreLatePhoto() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let photo = try MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: 0.5)
        let owner = MealAlbumRetrySelection()
        var attempts = 0
        var ids: [String] = []
        var firstWasStored = false
        var importer = MealPhotoImporter(store: MealPhotoFileStore(fileManager: LockableFiles(), rootDirectory: root))
        importer.makeIdentifier = {
            attempts += 1
            return UUID().uuidString.lowercased()
        }
        let originals: [MealPhotoOriginalLoader] = [
            { $0(photo); return nil },
            { loaded in
                firstWasStored = ((try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []).count == 2
                owner.release(ids)
                loaded(photo)
                return nil
            },
        ]
        let initial = owner.retainFailures(
            Array(repeating: ["status": "failed", "reason": "read_failed"], count: 2), originals: originals,
        )
        ids = initial.compactMap { $0["retryId"] as? String }
        let batch = try XCTUnwrap(owner.begin(ids))
        let results = run(importer, batch.map(\.loader), isCurrent: { owner.current(batch) })
        XCTAssertTrue(results.isEmpty)
        XCTAssertTrue(owner.finish(batch, results: results).isEmpty)
        XCTAssertNil(owner.begin(ids))
        XCTAssertEqual(attempts, 1)
        if LockableFiles.canStore {
            XCTAssertTrue(firstWasStored)
        }
        XCTAssertEqual((try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [], [])
    }

    private func importPhotos(_ count: Int, photo: Data) throws -> (peak: UInt64, originals: Int) {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let live = LiveOriginals()
        let sampler = FootprintSampler()
        let results = run(
            MealPhotoImporter(store: MealPhotoFileStore(rootDirectory: root)),
            [MealPhotoOriginalLoader](repeating: { $0(live.copy(photo)); return nil }, count: count),
        )
        XCTAssertEqual(results.count, count)
        if MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore() {
            XCTAssertTrue(results.allSatisfy { $0["status"] as? String == "stored" })
        }
        return (sampler.finish(), live.most)
    }

    private func run(
        _ importer: MealPhotoImporter,
        _ loaders: [MealPhotoOriginalLoader],
        isCurrent: @escaping () -> Bool = { true },
        onProgress: @escaping (Int) -> Void = { _ in },
    ) -> [[String: Any]] {
        let done = expectation(description: "import")
        var results: [[String: Any]] = []
        importer.importEach(loaders, on: queue, isCurrent: isCurrent, onProgress: onProgress) {
            results = $0
            done.fulfill()
        }
        wait(for: [done], timeout: 300)
        return results
    }

    private func temporaryRoot() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-import-\(UUID().uuidString)", isDirectory: true)
    }
}

/// Hands out separate copies of a photo and counts how many exist at the same time.
private final class LiveOriginals {
    private let lock = NSLock()
    private var live = 0
    private(set) var most = 0

    func copy(_ photo: Data) -> Data {
        let bytes = UnsafeMutableRawPointer.allocate(byteCount: photo.count, alignment: 16)
        photo.copyBytes(to: bytes.assumingMemoryBound(to: UInt8.self), count: photo.count)
        lock.withLock {
            live += 1
            most = max(most, live)
        }
        return Data(bytesNoCopy: bytes, count: photo.count, deallocator: .custom { pointer, _ in
            pointer.deallocate()
            self.lock.withLock { self.live -= 1 }
        })
    }
}
