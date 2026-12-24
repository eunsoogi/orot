import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Album imports that a device lock interrupts, with the shipping importer and file store. The
/// lock is simulated: originals cannot be read and protected files cannot be written until the
/// unlock. Photos are synthetic.
/// The fake file manager stands in for file protection, so stored files are checked on hosts
/// without it too. Where even that fails, only the attempts are checked.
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
        files.onRefusal = { DispatchQueue.global().async { lock.deviceUnlocked() } }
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
        guard attempts.count == 4, LockableFiles.canStore else { return }
        XCTAssertEqual(results.map { $0["id"] as? String }, [attempts[0], attempts[2], attempts[3]])
        XCTAssertEqual(results.map { $0["contentHash"] as? String }, photos.map(MealPhotoProcessor.contentHash))
        // A refused store leaves nothing behind, so each photo has one display copy and one thumbnail.
        XCTAssertEqual(
            try Set(FileManager.default.contentsOfDirectory(atPath: root.path)),
            Set([attempts[0], attempts[2], attempts[3]].flatMap { ["\($0).jpg", "\($0).thumb.jpg"] }),
        )
    }

    func testACopyThatALockBrokeHalfwayLeavesNoFileBehind() throws {
        try XCTSkipUnless(LockableFiles.canStore)
        for broken in [".jpg", ".thumb.jpg"] {
            let lock = MealPhotoLockWait()
            let files = LockableFiles()
            var (importer, root) = importer(files, lock)
            defer { try? FileManager.default.removeItem(at: root) }
            // The file is on disk when its protection is refused; the unlock comes after that.
            var written: [String] = []
            files.onRefusal = {
                written = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
                DispatchQueue.global().async { lock.deviceUnlocked() }
            }
            var attempts: [String] = []
            importer.makeIdentifier = {
                attempts.append(UUID().uuidString.lowercased())
                if attempts.count == 1 {
                    lock.deviceLocked()
                    files.refuse(broken)
                }
                return attempts[attempts.count - 1]
            }

            let result = try importer.importOriginal(MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: 0.5))

            XCTAssertEqual(attempts.count, 2)
            XCTAssertTrue(written.contains(attempts[0] + broken))
            let kept = try XCTUnwrap(attempts.last)
            XCTAssertEqual(result["id"] as? String, kept)
            XCTAssertEqual(
                try Set(FileManager.default.contentsOfDirectory(atPath: root.path)),
                ["\(kept).jpg", "\(kept).thumb.jpg"],
            )
        }
    }

    func testALockAfterTheTenthOfThirtyPhotosReadsTheUnreadOneAgain() throws {
        let album = try importAlbum(30, locks: .whileReading(10))
        XCTAssertEqual(album.reads, Array(0 ... 10) + Array(10 ..< 30))
        XCTAssertEqual(album.progress, Array(0 ... 30))
        XCTAssertEqual(album.results.count, 30)
        XCTAssertFalse(album.results.contains { $0["reason"] as? String == "unsupported" })
        guard LockableFiles.canStore else { return }
        XCTAssertEqual(album.results.map { $0["contentHash"] as? String }, album.photos.map(MealPhotoProcessor.contentHash))
        XCTAssertEqual(album.files.count, 60)
    }

    func testAnAlbumImportRepeatsAStoreThatALockBrokeWithoutReadingAgain() throws {
        let album = try importAlbum(3, locks: .whileStoring(1))
        XCTAssertEqual(album.steps, ["read 0", "store", "read 1", "store", "store", "read 2", "store"])
        XCTAssertEqual(album.progress, [0, 1, 2, 3])
        XCTAssertEqual(album.results.count, 3)
        guard LockableFiles.canStore else { return }
        XCTAssertEqual(album.results.map { $0["contentHash"] as? String }, album.photos.map(MealPhotoProcessor.contentHash))
        XCTAssertEqual(album.files.count, 6)
    }

    func testAnOriginalThatStaysUnreadableIsReportedInItsPlace() throws {
        for (locks, reads) in [(Lock.never, [0, 1, 2]), (.whileReading(1), [0, 1, 1, 2])] {
            let album = try importAlbum(3, locks: locks, unreadable: 1)
            XCTAssertEqual(album.reads, reads)
            XCTAssertEqual(album.progress, [0, 1, 2, 3])
            XCTAssertEqual(album.results.map { $0["reason"] as? String == "unsupported" }, [false, true, false])
        }
    }

    func testAnOwnerThatLeavesDuringALockGetsNoPhotosAndNoFiles() throws {
        for (locks, reads) in [(Lock.whileReading(1), [0, 1]), (.whileStoring(1), [0, 1])] {
            let album = try importAlbum(3, locks: locks, ownerLeaves: true)
            XCTAssertEqual(album.reads, reads)
            XCTAssertEqual(album.progress, [0, 1])
            XCTAssertEqual(album.results.count, 0)
            XCTAssertEqual(album.files, [])
        }
    }

    func testAFailureWithoutALockIsReportedAtOnce() throws {
        let files = LockableFiles()
        let (importer, root) = importer(files, MealPhotoLockWait())
        defer { try? FileManager.default.removeItem(at: root) }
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

    private enum Lock: Equatable {
        case never, whileReading(Int), whileStoring(Int)
    }

    private struct Album {
        var photos: [Data] = []
        var steps: [String] = []
        var progress: [Int] = []
        var results: [[String: Any]] = []
        var files: [String] = []

        var reads: [Int] {
            steps.compactMap { $0.hasPrefix("read ") ? Int($0.dropFirst(5)) : nil }
        }
    }

    /// Imports photos the way the album does, with one lock during the given step.
    private func importAlbum(_ count: Int, locks: Lock, unreadable: Int? = nil, ownerLeaves: Bool = false) throws -> Album {
        let lock = MealPhotoLockWait()
        let files = LockableFiles()
        files.onRefusal = { DispatchQueue.global().async { lock.deviceUnlocked() } }
        var (importer, root) = importer(files, lock)
        defer { try? FileManager.default.removeItem(at: root) }
        var album = Album()
        var hasLocked = false
        /// Locks once, at the first try of the chosen step.
        func locksNow(_ step: Lock) -> Bool {
            guard step == locks, !hasLocked else { return false }
            hasLocked = true
            lock.deviceLocked()
            return true
        }
        album.photos = try (0 ..< count).map {
            try MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: CGFloat($0 + 1) / CGFloat(count + 1))
        }
        importer.makeIdentifier = {
            if locksNow(.whileStoring(album.reads.last ?? 0)) {
                files.refuse()
            }
            album.steps.append("store")
            return UUID().uuidString.lowercased()
        }
        let photos = album.photos
        let loaders = photos.indices.map { index -> MealPhotoOriginalLoader in
            { loaded in
                album.steps.append("read \(index)")
                if locksNow(.whileReading(index)) {
                    loaded(nil)
                    DispatchQueue.global().async { lock.deviceUnlocked() }
                } else {
                    loaded(index == unreadable ? nil : photos[index])
                }
            }
        }
        let done = expectation(description: "import")
        importer.importEach(
            loaders, on: DispatchQueue(label: "orot.meal-photo.lock-test"),
            isCurrent: { !(ownerLeaves && hasLocked) }, onProgress: { album.progress.append($0) },
        ) {
            album.results = $0
            done.fulfill()
        }
        wait(for: [done], timeout: 30)
        album.files = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        return album
    }

    private func importer(_ files: FileManager, _ lock: MealPhotoLockWait) -> (MealPhotoImporter, URL) {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-lock-\(UUID().uuidString)", isDirectory: true)
        var importer = MealPhotoImporter(store: MealPhotoFileStore(fileManager: files, rootDirectory: root))
        importer.lockWait = lock
        return (importer, root)
    }
}

/// Refuses to protect the next photo file, as a locked device does, after its bytes were written.
/// Reports every other file as protected, also on a host that cannot protect files.
private final class LockableFiles: FileManager, @unchecked Sendable {
    /// Whether this host lets the shipping store keep a photo with the protection above.
    static let canStore: Bool = {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("meal-photo-lock-probe-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let store = MealPhotoFileStore(fileManager: LockableFiles(), rootDirectory: root)
        return (try? store.store(display: Data([1]), thumbnail: Data([1]), id: UUID().uuidString)) != nil
    }()

    /// Runs before the refusal is thrown, on the importing thread.
    var onRefusal: () -> Void = {}
    private var refused: String?
    private(set) var refusals = 0

    func refuse(_ suffix: String = ".jpg") {
        // Without a stored folder no photo file is reached, so the folder is refused instead.
        refused = Self.canStore ? suffix : ""
    }

    override func setAttributes(_ attributes: [FileAttributeKey: Any], ofItemAtPath path: String) throws {
        guard let suffix = refused, path.hasSuffix(suffix) else {
            try? super.setAttributes(attributes, ofItemAtPath: path)
            return
        }
        refused = nil
        refusals += 1
        onRefusal()
        throw CocoaError(.fileWriteNoPermission)
    }

    override func attributesOfItem(atPath path: String) throws -> [FileAttributeKey: Any] {
        var attributes = try super.attributesOfItem(atPath: path)
        attributes[.protectionKey] = FileProtectionType.complete
        return attributes
    }

    override func createDirectory(
        at url: URL, withIntermediateDirectories: Bool, attributes _: [FileAttributeKey: Any]?,
    ) throws {
        try super.createDirectory(at: url, withIntermediateDirectories: withIntermediateDirectories, attributes: nil)
    }
}
