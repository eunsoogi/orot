import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Album imports that a device lock interrupts, with the shipping importer and file store. The
/// lock is simulated: protected files refuse to be written until the unlock. Photos are synthetic.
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
        try XCTSkipUnless(MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore(), "host lacks protected files")
        let lock = MealPhotoLockWait()
        let files = LockableFiles(lock: lock, locksAtPhoto: 2)
        let (importer, root) = importer(files, lock)
        defer { try? FileManager.default.removeItem(at: root) }
        let photos = try [0.2, 0.5, 0.8].map { try MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: $0) }

        let results = photos.map(importer.importOriginal)

        XCTAssertEqual(files.refusals, 1)
        XCTAssertEqual(results.map { $0["status"] as? String }, ["stored", "stored", "stored"])
        XCTAssertEqual(results.map { $0["contentHash"] as? String }, photos.map(MealPhotoProcessor.contentHash))
        let ids = results.compactMap { $0["id"] as? String }
        XCTAssertEqual(Set(ids).count, 3)
        // A refused store leaves nothing behind, so each photo has one display copy and one thumbnail.
        XCTAssertEqual(
            try Set(FileManager.default.contentsOfDirectory(atPath: root.path)),
            Set(ids.flatMap { ["\($0).jpg", "\($0).thumb.jpg"] }),
        )
    }

    func testAFailureWithoutALockIsReportedAtOnce() throws {
        let files = LockableFiles(lock: nil, locksAtPhoto: 1)
        let (importer, root) = importer(files, MealPhotoLockWait())
        defer { try? FileManager.default.removeItem(at: root) }
        let result = try importer.importOriginal(MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: 0.5))
        XCTAssertEqual(result as NSDictionary, ["status": "failed", "reason": "protection_unavailable"])
        XCTAssertEqual(files.refusals, 1)
    }

    func testAnUnreadablePhotoDoesNotWaitForTheUnlock() {
        let lock = MealPhotoLockWait()
        lock.deviceLocked()
        let (importer, _) = importer(LockableFiles(lock: lock, locksAtPhoto: 0), lock)
        XCTAssertEqual(importer.importOriginal(Data("text".utf8)) as NSDictionary, ["status": "failed", "reason": "unsupported"])
    }

    private func importer(_ files: FileManager, _ lock: MealPhotoLockWait) -> (MealPhotoImporter, URL) {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-lock-\(UUID().uuidString)", isDirectory: true)
        var importer = MealPhotoImporter(store: MealPhotoFileStore(fileManager: files, rootDirectory: root))
        importer.lockWait = lock
        return (importer, root)
    }
}

/// Refuses protection from the given photo on, until the unlock it announces from another thread.
private final class LockableFiles: FileManager, @unchecked Sendable {
    private let device: MealPhotoLockWait?
    private let locksAtPhoto: Int
    private let state = NSLock()
    private var photos: Set<String> = []
    private var locked = false
    private(set) var refusals = 0

    init(lock: MealPhotoLockWait?, locksAtPhoto: Int) {
        device = lock
        self.locksAtPhoto = locksAtPhoto
        super.init()
    }

    override func setAttributes(_ attributes: [FileAttributeKey: Any], ofItemAtPath path: String) throws {
        let refused = state.withLock { () -> Bool in
            guard path.hasSuffix(".jpg") else { return locked }
            photos.insert(String(URL(fileURLWithPath: path).lastPathComponent.prefix(36)))
            if photos.count == locksAtPhoto, refusals == 0 {
                locked = true
            }
            if locked {
                refusals += 1
            }
            return locked
        }
        guard refused else { return try super.setAttributes(attributes, ofItemAtPath: path) }
        device?.deviceLocked()
        DispatchQueue.global().async {
            self.state.withLock { self.locked = false }
            self.device?.deviceUnlocked()
        }
        throw CocoaError(.fileWriteNoPermission)
    }
}
