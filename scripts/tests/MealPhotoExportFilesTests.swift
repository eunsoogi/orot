import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Host regressions for the meal photo export copies with synthetic bytes only. They prove the
/// name rules, that a copy carries the bytes but not the stamp-key attribute, that a rejected
/// request leaves no directory behind, that a failed copy or cleanup never blocks the next
/// export, and that cancellation is per request. The share sheet itself needs a device.
final class MealPhotoExportFilesTests: XCTestCase {
    func testExportCopiesTheAlreadyStampedJPEGWithoutReencoding() throws {
        try XCTSkipUnless(MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore(), "host lacks protected files")
        let source = try syntheticSource()
        let plain = try Data(contentsOf: source)
        let stamped = try MealPhotoStamper.stamp(plain, text: "12:00\n2026년 12월 7일")
        XCTAssertNotEqual(stamped, plain)
        try stamped.write(to: source)
        let request = MealPhotoExportFiles.beginRequest()
        let copy = try MealPhotoExportFiles.copy([(source, "orot-meal-20261207-1200-1.jpg")], request: request)
        defer { try? MealPhotoExportFiles.finish(copy.directory) }
        XCTAssertEqual(try Data(contentsOf: copy.files[0]), stamped)
    }

    override func tearDown() {
        MealPhotoExportFiles.beginRequest()
        super.tearDown()
    }

    func testExportNamesFollowTheMealPattern() {
        XCTAssertTrue(MealPhotoExportFiles.isExportName("orot-meal-20261207-1234-1.jpg"))
        XCTAssertTrue(MealPhotoExportFiles.isExportName("orot-meal-20261207-0905-1000.jpg"))
        for name in [
            "orot-meal-2026127-1234-1.jpg", "orot-meal-20261207-1234-.jpg", "../orot-meal-20261207-1234-1.jpg",
            "orot-meal-20261207-1234-1.jpeg", "orot-meal-20261207-1234-1.jpg/x", "photo.jpg",
        ] {
            XCTAssertFalse(MealPhotoExportFiles.isExportName(name), name)
        }
    }

    func testRejectsDuplicateOrInvalidNamesBeforeCreatingADirectory() throws {
        let source = try syntheticSource()
        for names in [["orot-meal-20261207-1234-1.jpg", "orot-meal-20261207-1234-1.jpg"], ["bad.jpg"], []] {
            XCTAssertThrowsError(try MealPhotoExportFiles.copy(names.map { (source, $0) })) { error in
                XCTAssertEqual(error as? MealPhotoExportFailure, .invalidName)
            }
        }
        XCTAssertEqual(MealPhotoExportFiles.folder.residueCount(), 0)
    }

    func testCopyKeepsBytesButDropsTheStampKeyAttribute() throws {
        try XCTSkipUnless(MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore(), "host lacks protected files")
        let source = try syntheticSource()
        let names = ["orot-meal-20261207-1234-1.jpg", "orot-meal-20261207-1234-2.jpg"]
        let copy = try MealPhotoExportFiles.copy(names.map { (source, $0) })
        XCTAssertEqual(copy.files.map(\.lastPathComponent), names)
        for file in copy.files {
            XCTAssertEqual(try Data(contentsOf: file), try Data(contentsOf: source))
            XCTAssertEqual(getxattr(file.path, MealPhotoFileStore.stampKeyAttribute, nil, 0, 0, 0), -1)
            XCTAssertEqual(file.deletingLastPathComponent(), copy.directory)
        }
        XCTAssertThrowsError(try MealPhotoExportFiles.copy([(source, names[0])])) { error in
            XCTAssertEqual(error as? MealPhotoExportFailure, .busy)
        }
        try MealPhotoExportFiles.folder.finish(copy.directory)
        XCTAssertEqual(MealPhotoExportFiles.folder.residueCount(), 0)
    }

    func testStartingTheNextRequestDoesNotReviveTheCancelledRequest() {
        let retired = MealPhotoExportFiles.beginRequest()
        XCTAssertNoThrow(try MealPhotoExportFiles.throwIfCancelled(retired))
        MealPhotoExportFiles.cancel()
        XCTAssertThrowsError(try MealPhotoExportFiles.throwIfCancelled(retired)) { error in
            XCTAssertEqual(error as? MealPhotoExportFailure, .cancelled)
        }
        let current = MealPhotoExportFiles.beginRequest()
        XCTAssertNoThrow(try MealPhotoExportFiles.throwIfCancelled(current))
        XCTAssertThrowsError(try MealPhotoExportFiles.throwIfCancelled(retired)) { error in
            XCTAssertEqual(error as? MealPhotoExportFailure, .cancelled)
        }
    }

    func testFailedCopyRemovesItsDirectoryAndFreesTheSlot() throws {
        let source = try syntheticSource()
        let gone = source.deletingLastPathComponent().appendingPathComponent("gone-\(UUID().uuidString).jpg")
        XCTAssertThrowsError(try MealPhotoExportFiles.copy([
            (source, "orot-meal-20261207-1234-1.jpg"), (gone, "orot-meal-20261207-1234-2.jpg"),
        ]))
        XCTAssertEqual(try exportDirectories(), [])
        XCTAssertNoThrow(try MealPhotoExportFiles.folder.withIdleSlot {})
    }

    func testFailedCleanupFreesTheSlotAndTheNextExportSweepsIt() throws {
        let folder = MealPhotoExportFiles.folder
        let stuck = try folder.begin()
        try Data([1]).write(to: stuck.appendingPathComponent("orot-meal-20261207-1234-1.jpg"))
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.root.path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.root.path) }
        XCTAssertThrowsError(try MealPhotoExportFiles.finish(stuck)) { error in
            XCTAssertEqual(error as? MealPhotoExportFailure, .cleanupFailed)
        }
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.root.path)
        // The next export is not blocked and sweeps the copy the failed cleanup left behind.
        let next = try folder.begin()
        XCTAssertFalse(FileManager.default.fileExists(atPath: stuck.path))
        try MealPhotoExportFiles.finish(next)
        XCTAssertEqual(try exportDirectories(), [])
    }

    func testPresentationCleanupRemovesCopiesAndPreservesOutcome() throws {
        let folder = MealPhotoExportFiles.folder
        let directory = try folder.begin()
        try Data([1]).write(to: directory.appendingPathComponent("orot-meal-20261207-1234-1.jpg"))
        XCTAssertTrue(MealPhotoExportFiles.finishAfterPresentation(directory))
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path))
        XCTAssertNoThrow(try folder.withIdleSlot {})
    }

    func testPresentationOutcomeSurvivesFailedCleanupAndNextExportSweeps() throws {
        let manager = FileManager.default
        let folder = MealPhotoExportFiles.folder
        let directory = try folder.begin()
        defer {
            try? manager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.root.path)
            try? MealPhotoExportFiles.finish(directory)
        }
        try Data([1]).write(to: directory.appendingPathComponent("orot-meal-20261207-1234-1.jpg"))
        try manager.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.root.path)

        XCTAssertTrue(MealPhotoExportFiles.finishAfterPresentation(directory))
        XCTAssertTrue(manager.fileExists(atPath: directory.path))
        XCTAssertNoThrow(try folder.withIdleSlot {})

        try manager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.root.path)
        let next = try folder.begin()
        defer { try? MealPhotoExportFiles.finish(next) }
        XCTAssertFalse(manager.fileExists(atPath: directory.path))
        try MealPhotoExportFiles.finish(next)
        XCTAssertEqual(try exportDirectories(), [])
    }

    func testCopyErrorSurvivesFailedCleanupAndNextExportSweeps() throws {
        let manager = FileManager.default
        let folder = MealPhotoExportFiles.folder
        let directory = try folder.begin()
        let target = directory.appendingPathComponent("orot-meal-20261207-1234-2.jpg")
        let missing = directory.appendingPathComponent("missing-synthetic-source.jpg")
        defer {
            try? manager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.root.path)
            try? MealPhotoExportFiles.finish(directory)
        }
        try Data([1]).write(to: directory.appendingPathComponent("orot-meal-20261207-1234-1.jpg"))
        try manager.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder.root.path)
        var copyError: NSError?
        XCTAssertThrowsError(try MealPhotoExportFiles.withCopyFailureCleanup(directory) {
            do {
                try Data(contentsOf: missing).write(to: target, options: [.atomic, .completeFileProtection])
            } catch {
                copyError = error as NSError
                throw error
            }
        }) { error in
            let reported = error as NSError
            XCTAssertEqual(reported.domain, copyError?.domain)
            XCTAssertEqual(reported.code, copyError?.code)
            XCTAssertEqual(MealPhotoImporter.errorCode(for: error), "MEAL_PHOTO_FAILED")
        }
        XCTAssertNotNil(copyError)
        XCTAssertTrue(manager.fileExists(atPath: directory.path))
        XCTAssertNoThrow(try folder.withIdleSlot {})

        try manager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.root.path)
        let next = try folder.begin()
        defer { try? MealPhotoExportFiles.finish(next) }
        XCTAssertFalse(manager.fileExists(atPath: directory.path))
        try MealPhotoExportFiles.finish(next)
        XCTAssertEqual(try exportDirectories(), [])
    }

    private func exportDirectories() throws -> [URL] {
        let root = MealPhotoExportFiles.folder.root
        guard FileManager.default.fileExists(atPath: root.path) else { return [] }
        return try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
    }

    private func syntheticSource() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("export-source-\(UUID().uuidString).jpg")
        try MealPhotoStampFixtures.jpeg(width: 64, height: 48, white: 1).write(to: url)
        let key = "synthetic-key"
        _ = key.utf8CString.withUnsafeBufferPointer { buffer in
            setxattr(url.path, MealPhotoFileStore.stampKeyAttribute, buffer.baseAddress, buffer.count, 0, 0)
        }
        XCTAssertGreaterThan(getxattr(url.path, MealPhotoFileStore.stampKeyAttribute, nil, 0, 0, 0), 0)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }
}
