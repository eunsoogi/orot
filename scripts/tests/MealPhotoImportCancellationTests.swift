import Foundation
@testable import NativeSwiftRegressions
import XCTest

final class MealPhotoImportCancellationTests: XCTestCase {
    func testWithheldCallbackCancelsOnceAndCannotAffectFreshImport() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-cancel-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let image = try MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: 0.5)
        let queue = DispatchQueue(label: "orot.meal-photo.cancel-test")
        let importer = MealPhotoImporter(store: MealPhotoFileStore(fileManager: LockableFiles(), rootDirectory: root))
        let registry = MealPhotoImportRegistry()
        let first = try XCTUnwrap(registry.begin("first"))
        let loading = expectation(description: "second original is waiting")
        let completed = expectation(description: "cancel settles independently")
        let cancelledProvider = expectation(description: "cooperative provider cancel requested")
        let provider = Progress(totalUnitCount: 1)
        provider.cancellationHandler = { cancelledProvider.fulfill() }
        var late: ((Data?) -> Void)?
        var counts: [Int] = []
        let loaders: [MealPhotoOriginalLoader] = [
            { loaded in loaded(image); return nil },
            { loaded in late = loaded; loading.fulfill(); return provider },
            { _ in XCTFail("retired import must not read another original"); return nil },
        ]
        importer.importEach(loaders, on: queue, isCurrent: { true }, operation: first, onProgress: { counts.append($0) }) { output in
            XCTAssertTrue(output.isEmpty)
            registry.end("first")
            completed.fulfill()
        }
        wait(for: [loading], timeout: 10)
        registry.cancel("first")
        registry.cancel("first")
        wait(for: [completed, cancelledProvider], timeout: 10)
        XCTAssertTrue(provider.isCancelled)
        XCTAssertEqual(counts, [0, 1])
        XCTAssertEqual((try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [], [])

        let fresh = try XCTUnwrap(registry.begin("fresh"))
        let freshDone = expectation(description: "fresh import finishes once")
        var freshCount = 0
        importer.importEach([{ loaded in loaded(image); loaded(image); return nil }], on: queue, isCurrent: { true }, operation: fresh) { output in
            freshCount = output.count
            registry.end("fresh")
            freshDone.fulfill()
        }
        registry.cancel("first")
        late?(image)
        late?(image)
        wait(for: [freshDone], timeout: 10)
        queue.sync {}
        XCTAssertEqual(freshCount, 1)
        XCTAssertEqual(counts, [0, 1])
        XCTAssertFalse(fresh.isCancelled)
        if LockableFiles.canStore {
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path).count, 2)
        }
    }

    func testCancellationWakesOnlyItsProtectedWaitWithoutUnlockingOtherWaiters() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-cancel-lock-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let lock = MealPhotoLockWait()
        var importer = MealPhotoImporter(store: MealPhotoFileStore(rootDirectory: root))
        importer.lockWait = lock
        let run = MealPhotoImportRun()
        let loading = expectation(description: "locked original")
        let done = expectation(description: "cancelled without unlock")
        let queue = DispatchQueue(label: "orot.meal-photo.cancel-lock-test")
        let before = lock.lockCount
        importer.importEach([{ loaded in
            lock.deviceLocked()
            loaded(nil)
            loading.fulfill()
            return nil
        }], on: queue, isCurrent: { true }, operation: run) { output in
            XCTAssertTrue(output.isEmpty)
            done.fulfill()
        }
        wait(for: [loading], timeout: 10)
        let other = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            XCTAssertTrue(lock.waitOut(since: before))
            other.signal()
        }
        run.cancel()
        wait(for: [done], timeout: 10)
        XCTAssertEqual(other.wait(timeout: .now()), .timedOut)
        lock.deviceUnlocked()
        XCTAssertEqual(other.wait(timeout: .now() + 10), .success)
    }

    func testCleanupDebtWaitsForAnActualUnlockAndRunsOnce() {
        let lock = MealPhotoLockWait()
        lock.deviceLocked()
        var removals = 0
        let before = lock.unlockCount
        lock.afterUnlock(since: before) { removals += 1 }
        lock.wake()
        XCTAssertEqual(removals, 0)
        lock.deviceUnlocked()
        XCTAssertEqual(removals, 1)
        lock.deviceUnlocked()
        XCTAssertEqual(removals, 1)
        // The access wake may race the failed cleanup's registration.
        lock.afterUnlock(since: before) { removals += 1 }
        XCTAssertEqual(removals, 2)
    }
}
