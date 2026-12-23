import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Album imports that a device lock interrupts, with the shipping importer and file store. The
/// lock is simulated: protected files refuse to be written until the unlock. Photos are synthetic.
/// On hosts without file protection every store fails, so there only the attempts are checked.
final class MealPhotoLockWaitTests: XCTestCase {
    func testAStepThatALockBrokeRunsAgainAfterTheUnlockAndOthersDoNot() {
        let lock = MealPhotoLockWait()
        var steps = 0
        let result = lock.run { () -> Int in
            steps += 1
            guard steps == 1 else { return steps }
            lock.deviceLocked()
            DispatchQueue.global().async { lock.deviceUnlocked() }
            return steps
        } isBroken: {
            $0 < 3
        }
        // The lock broke the first step. The second failed without one, so it is not repeated.
        XCTAssertEqual(result, 2)
    }

    func testALockDuringAnImportStoresEveryPhotoOnceAfterTheUnlock() throws {
        let lock = MealPhotoLockWait()
        let files = LockableFiles()
        files.onRefusal = { lock.deviceUnlocked() }
        var (importer, root) = importer(files, lock)
        defer { try? FileManager.default.removeItem(at: root) }
        var attempts: [String] = []
        importer.makeIdentifier = {
            attempts.append(UUID().uuidString.lowercased())
            if attempts.count == 2 {
                lock.deviceLocked()
                files.refuse()
            }
            return attempts[attempts.count - 1]
        }
        let photos = try [0.2, 0.5, 0.8].map { try MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: $0) }

        let results = photos.map(importer.importOriginal)

        // Only the second photo, which the lock broke, is stored again.
        XCTAssertEqual(files.refusals, 1)
        XCTAssertEqual(attempts.count, 4)
        guard attempts.count == 4, MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore() else { return }
        XCTAssertEqual(results.map { $0["id"] as? String }, [attempts[0], attempts[2], attempts[3]])
        XCTAssertEqual(results.map { $0["contentHash"] as? String }, photos.map(MealPhotoProcessor.contentHash))
        // A refused store leaves nothing behind, so each photo has one display copy and one thumbnail.
        XCTAssertEqual(
            try Set(FileManager.default.contentsOfDirectory(atPath: root.path)),
            Set([attempts[0], attempts[2], attempts[3]].flatMap { ["\($0).jpg", "\($0).thumb.jpg"] }),
        )
    }

    func testAFailureWithoutALockIsReportedAtOnce() throws {
        let files = LockableFiles()
        let (importer, root) = importer(files, MealPhotoLockWait())
        defer { try? FileManager.default.removeItem(at: root) }
        // Creating the folder would use up the refusal without reporting it.
        _ = try? importer.store.directory()
        files.refuse()
        let result = try importer.importOriginal(MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: 0.5))
        XCTAssertEqual(result as NSDictionary, ["status": "failed", "reason": "protection_unavailable"])
        XCTAssertEqual(files.refusals, 1)
    }

    func testAnUnreadablePhotoDoesNotWaitForTheUnlock() {
        let lock = MealPhotoLockWait()
        lock.deviceLocked()
        let (importer, _) = importer(LockableFiles(), lock)
        XCTAssertEqual(importer.importOriginal(Data("text".utf8)) as NSDictionary, ["status": "failed", "reason": "unsupported"])
    }

    private func importer(_ files: FileManager, _ lock: MealPhotoLockWait) -> (MealPhotoImporter, URL) {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-lock-\(UUID().uuidString)", isDirectory: true)
        var importer = MealPhotoImporter(store: MealPhotoFileStore(fileManager: files, rootDirectory: root))
        importer.lockWait = lock
        return (importer, root)
    }
}

/// Refuses to protect the next file, as a locked device does, and then tells of the unlock
/// from another thread.
private final class LockableFiles: FileManager, @unchecked Sendable {
    var onRefusal: @Sendable () -> Void = {}
    private var refusesNext = false
    private(set) var refusals = 0

    func refuse() {
        refusesNext = true
    }

    override func setAttributes(_ attributes: [FileAttributeKey: Any], ofItemAtPath path: String) throws {
        guard refusesNext else { return try super.setAttributes(attributes, ofItemAtPath: path) }
        refusesNext = false
        refusals += 1
        DispatchQueue.global().async(execute: onRefusal)
        throw CocoaError(.fileWriteNoPermission)
    }
}
