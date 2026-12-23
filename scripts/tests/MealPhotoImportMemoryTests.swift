import CoreGraphics
import Darwin
import Foundation
import ImageIO
@testable import NativeSwiftRegressions
import UniformTypeIdentifiers
import XCTest

/// Album imports with the shipping importer and synthetic photos: one original in memory at a
/// time for any number of photos, failures kept in their place, and nothing left after the
/// owner goes away. Hosts without file protection still load and decode every photo; there the
/// store refuses the files, so only the checks on stored files are skipped.
final class MealPhotoImportMemoryTests: XCTestCase {
    private let queue = DispatchQueue(label: "orot.meal-photo.import-test")

    func testPeakMemoryDoesNotGrowFromTenToOneHundredPhotos() throws {
        let photo = try noisyJPEG(width: 4032, height: 3024)
        // The first pass fills image and allocator caches, so both measured passes start alike.
        _ = try importPhotos(3, photo: photo)
        let ten = try importPhotos(10, photo: photo)
        let hundred = try importPhotos(100, photo: photo)
        print("MEAL_PHOTO_IMPORT_MEMORY original_mb=\(megabytes(UInt64(photo.count))) "
            + "peak10_mb=\(megabytes(ten.peak)) peak100_mb=\(megabytes(hundred.peak)) "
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
        let loaders: [MealPhotoOriginalLoader] = [{ $0(photo) }, { $0(nil) }, { $0(photo) }, { $0(Data("text".utf8)) }]
        let results = run(MealPhotoImporter(store: MealPhotoFileStore(rootDirectory: root)), loaders)
        XCTAssertEqual(results.map { $0["status"] as? String }, ["stored", "failed", "stored", "failed"])
        XCTAssertEqual(results.compactMap { $0["reason"] as? String }, ["unsupported", "unsupported"])
    }

    func testAnOwnerThatGoesAwayStopsLoadingAndLeavesNoFiles() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let photo = try MealPhotoStampFixtures.jpeg(width: 640, height: 480, white: 0.5)
        var loaded = 0
        let loaders = [MealPhotoOriginalLoader](repeating: { loaded += 1; $0(photo) }, count: 5)
        let store = MealPhotoFileStore(rootDirectory: root)
        XCTAssertEqual(run(MealPhotoImporter(store: store), loaders, isCurrent: { loaded < 2 }).count, 0)
        XCTAssertEqual(loaded, 2)
        XCTAssertEqual((try? FileManager.default.contentsOfDirectory(atPath: root.path))?.filter { $0.hasSuffix(".jpg") } ?? [], [])
    }

    private func importPhotos(_ count: Int, photo: Data) throws -> (peak: UInt64, originals: Int) {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let live = LiveOriginals()
        let sampler = FootprintSampler()
        let results = run(
            MealPhotoImporter(store: MealPhotoFileStore(rootDirectory: root)),
            [MealPhotoOriginalLoader](repeating: { $0(live.copy(photo)) }, count: count),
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
    ) -> [[String: Any]] {
        let done = expectation(description: "import")
        var results: [[String: Any]] = []
        importer.importEach(loaders, on: queue, isCurrent: isCurrent) {
            results = $0
            done.fulfill()
        }
        wait(for: [done], timeout: 300)
        return results
    }

    private func megabytes(_ bytes: UInt64) -> UInt64 {
        bytes / 1_048_576
    }

    private func temporaryRoot() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-import-\(UUID().uuidString)", isDirectory: true)
    }

    /// Noise compresses badly, so the file is as large as a detailed camera photo.
    private func noisyJPEG(width: Int, height: Int) throws -> Data {
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        var seed: UInt32 = 1
        for index in pixels.indices {
            seed = seed &* 1_664_525 &+ 1_013_904_223
            pixels[index] = UInt8(96 + (seed >> 24) % 64)
        }
        let context = try XCTUnwrap(CGContext(
            data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ))
        let output = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil))
        try CGImageDestinationAddImage(destination, XCTUnwrap(context.makeImage()), [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        XCTAssertLessThan(output.length, MealPhotoProcessor.maxSourceBytes)
        return output as Data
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

/// Highest physical footprint of this process, the value iOS limits, sampled every 2 ms.
private final class FootprintSampler {
    private let lock = NSLock()
    private var peak: UInt64 = 0
    private var running = true
    private let stopped = DispatchSemaphore(value: 0)

    init() {
        Thread.detachNewThread { [self] in
            while lock.withLock({ running }) {
                let now = Self.footprint()
                lock.withLock { peak = max(peak, now) }
                usleep(2000)
            }
            stopped.signal()
        }
    }

    func finish() -> UInt64 {
        lock.withLock { running = false }
        stopped.wait()
        return peak
    }

    private static func footprint() -> UInt64 {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let status = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return status == KERN_SUCCESS ? info.phys_footprint : 0
    }
}
