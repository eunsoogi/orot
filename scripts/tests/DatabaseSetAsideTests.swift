import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Starting fresh without the key, with synthetic files in a private temporary container.
/// A move that ends in the middle is tried at every single step, and so is putting it back.
final class DatabaseSetAsideTests: XCTestCase {
    private struct Stopped: Error {}

    private var root = URL(fileURLWithPath: "/")
    private let original = [
        "Library/orot-secure.db": "records",
        "Library/orot-secure.db-wal": "latest records",
        "Library/orot-secure.db-shm": "index",
        "Library/orot-secure.db-journal": "journal",
        "Support/MealPhotos/meal.jpg": "meal",
        "Support/MedicalDocuments/report.pdf": "report",
        "Support/ConversationSentPhotos/sent.jpg": "sent",
        "Support/Recordings/visit.m4a": "voice",
        "Support/PreservedBeforeRestore/20260101-000000/database/orot-secure.db-wal": "kept earlier",
    ]
    private let finished = [
        "Support/PreservedBeforeRestore/slot/database/orot-secure.db": "records",
        "Support/PreservedBeforeRestore/slot/database/orot-secure.db-wal": "latest records",
        "Support/PreservedBeforeRestore/slot/database/orot-secure.db-shm": "index",
        "Support/PreservedBeforeRestore/slot/database/orot-secure.db-journal": "journal",
        "Support/PreservedBeforeRestore/slot/MealPhotos/meal.jpg": "meal",
        "Support/PreservedBeforeRestore/slot/MedicalDocuments/report.pdf": "report",
        "Support/PreservedBeforeRestore/slot/ConversationSentPhotos/sent.jpg": "sent",
        "Support/Recordings/visit.m4a": "voice",
        "Support/PreservedBeforeRestore/20260101-000000/database/orot-secure.db-wal": "kept earlier",
    ]

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("orot-set-aside-\(UUID().uuidString)")
        for (path, text) in original {
            try write(path, text)
        }
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: root)
    }

    private var device: URL {
        root.appendingPathComponent("device")
    }

    private func write(_ path: String, _ text: String) throws {
        let url = device.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: url)
    }

    private func files(_ container: URL) throws -> [String: String] {
        var found: [String: String] = [:]
        for path in try FileManager.default.subpathsOfDirectory(atPath: container.path) {
            let url = container.appendingPathComponent(path)
            guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else { continue }
            found[path] = try String(decoding: Data(contentsOf: url), as: UTF8.self)
        }
        return found
    }

    private func setAside(keyIsMissing: () throws -> Bool = { true }, willMove: @escaping () throws -> Void = {}) throws -> Bool {
        try ICloudBackupRestorePlacement(
            sets: [], database: device.appendingPathComponent("Library/orot-secure.db"),
            preserved: device.appendingPathComponent("Support/PreservedBeforeRestore/slot"), willMove: willMove,
        ).setDatabaseAside(keyIsMissing: keyIsMissing)
    }

    /// What the next start does before it looks for the database.
    private func startAgain(_ container: URL, willMove: () throws -> Void = {}) throws {
        try ICloudBackupRestorePlacement.undoInterruptedMoves(
            database: container.appendingPathComponent("Library/orot-secure.db"),
            preservedRoot: container.appendingPathComponent("Support/PreservedBeforeRestore"), willMove: willMove,
        )
    }

    private func unfinishedFolders(_ container: URL) throws -> [String] {
        try FileManager.default.subpathsOfDirectory(atPath: container.path).filter { $0.contains(ICloudBackupRestorePlacement.unfinishedSuffix) }
    }

    func testEverythingIsKeptUnchangedAndOutOfTheDeviceBackup() throws {
        XCTAssertTrue(try setAside())
        XCTAssertEqual(try files(device), finished)
        XCTAssertEqual(try unfinishedFolders(device), [])
        let slot = device.appendingPathComponent("Support/PreservedBeforeRestore/slot")
        XCTAssertEqual(try slot.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        try startAgain(device)
        XCTAssertEqual(try files(device), finished, "a finished move is never put back")
    }

    func testAKeyThatIsThereOrCannotBeReadMovesNothing() throws {
        XCTAssertFalse(try setAside(keyIsMissing: { false }))
        XCTAssertEqual(try files(device), original)
        XCTAssertThrowsError(try setAside(keyIsMissing: { throw Stopped() }))
        XCTAssertEqual(try files(device), original)
    }

    func testWithoutAnyFileNothingIsCreated() throws {
        try FileManager.default.removeItem(at: device)
        XCTAssertTrue(try setAside())
        XCTAssertFalse(FileManager.default.fileExists(atPath: device.path))
        XCTAssertNoThrow(try startAgain(device))
    }

    func testAnExistingKeptFolderIsNeverUsedAgain() throws {
        try write("Support/PreservedBeforeRestore/slot/database/orot-secure.db", "another")
        let before = try files(device)
        XCTAssertThrowsError(try setAside())
        XCTAssertEqual(try files(device), before)
    }

    func testAFailureAtEveryStepPutsEverythingBack() throws {
        var steps = 0
        for failing in 1 ... 8 {
            steps = 0
            XCTAssertThrowsError(try setAside(willMove: {
                steps += 1
                if steps == failing {
                    throw Stopped()
                }
            }), "step \(failing)") { XCTAssertTrue($0 is Stopped) }
            XCTAssertEqual(try files(device), original, "step \(failing)")
            XCTAssertEqual(try unfinishedFolders(device), [])
        }
        steps = 0
        XCTAssertTrue(try setAside(willMove: { steps += 1 }))
        XCTAssertEqual(steps, 8, "four database files, three folders and the last rename")
    }

    func testAnAppThatEndsAtEveryStepStartsAsBefore() throws {
        var stopped: [URL] = []
        // A copy of the container before each move is what an ended app leaves behind.
        XCTAssertTrue(try setAside(willMove: {
            let copy = self.root.appendingPathComponent("stopped-\(stopped.count)")
            try FileManager.default.copyItem(at: self.device, to: copy)
            stopped.append(copy)
        }))
        XCTAssertEqual(stopped.count, 8)
        for (index, container) in stopped.enumerated() {
            // Putting back can end in the middle too: each of these starts ends after one move.
            for _ in 1 ... 8 {
                var moves = 0
                try? startAgain(container, willMove: {
                    moves += 1
                    if moves > 1 {
                        throw Stopped()
                    }
                })
            }
            XCTAssertEqual(try files(container), original, "ended before move \(index + 1)")
            XCTAssertEqual(try unfinishedFolders(container), [])
        }
    }

    func testNothingIsReplacedWhenAnotherDatabaseAppeared() throws {
        try FileManager.default.createDirectory(
            at: device.appendingPathComponent("Support/PreservedBeforeRestore/slot.moving"), withIntermediateDirectories: true,
        )
        try FileManager.default.moveItem(
            at: device.appendingPathComponent("Support/MealPhotos"),
            to: device.appendingPathComponent("Support/PreservedBeforeRestore/slot.moving/MealPhotos"),
        )
        try write("Support/PreservedBeforeRestore/slot.moving/database/orot-secure.db", "older")
        var expected = original
        expected["Support/MealPhotos/meal.jpg"] = nil
        expected["Support/PreservedBeforeRestore/slot/MealPhotos/meal.jpg"] = "meal"
        expected["Support/PreservedBeforeRestore/slot/database/orot-secure.db"] = "older"
        try startAgain(device)
        XCTAssertEqual(try files(device), expected)
    }

    func testDeletingAllDataRemovesWhatWasKept() throws {
        XCTAssertTrue(try setAside())
        let support = device.appendingPathComponent("Support")
        let roots: [LocalDataFolders.Base: URL] = [.support: support, .caches: root, .temporary: root]
        XCTAssertEqual(try LocalDataFiles(roots: roots).removeAll(), [])
        XCTAssertEqual(try files(device), [:])
    }
}
