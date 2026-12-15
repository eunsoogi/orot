import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// A placement that fails partway, against a snapshot written by the shipping
/// backup engine and read back by the shipping restore source. Each test
/// compares what is on disk with what the failure code tells the person, then
/// retries the restore to the end.
final class ICloudBackupRestoreRollbackTests: XCTestCase {
    private var source: ICloudBackupTestContainer!
    private var device: ICloudBackupTestContainer!
    private let remote = ICloudBackupTestRemote()
    private let keychain = ICloudBackupTestKeychain()
    private let photos = (0 ..< 3).map { _ in "\(UUID().uuidString.lowercased()).jpg" }
    private let recording = "\(UUID().uuidString).m4a"
    private let deviceOnly = "\(UUID().uuidString.lowercased()).jpg"

    override func setUp() async throws {
        source = try ICloudBackupTestContainer()
        device = try ICloudBackupTestContainer()
        for (index, photo) in photos.enumerated() {
            try source.write("mealPhotos", photo, Data("meal \(index)".utf8))
        }
        try source.write("recordings", recording, Data("voice".utf8))
        let staging = source.staging()
        _ = try await ICloudBackupEngine(
            remote: remote, keys: BackupKeyRing(storage: keychain), sets: source.sets, staging: staging,
            ledgerURL: source.root.appendingPathComponent("ledger.json"), deviceLabel: "iPhone", now: { self.remote.now },
        ).run(source.exportDatabase(staging, Data("records".utf8)), adoptAccount: false)
        // The device already holds another photo under a backed-up name, and one of its own.
        try device.write("mealPhotos", photos[1], Data("device meal".utf8))
        try device.write("mealPhotos", deviceOnly, Data("device only".utf8))
        try FileManager.default.createDirectory(at: device.set("recordings").directory, withIntermediateDirectories: true)
    }

    override func tearDown() {
        for id in ["mealPhotos", "recordings"] {
            setWritable(device.set(id).directory, true)
        }
        source.remove()
        device.remove()
    }

    private var database: URL {
        device.root.appendingPathComponent("Library/orot-secure.db")
    }

    private var preserved: URL {
        device.root.appendingPathComponent("PreservedBeforeRestore/slot")
    }

    private var restoreRoot: URL {
        device.root.appendingPathComponent("Restore/token")
    }

    private func setWritable(_ url: URL, _ writable: Bool) {
        try? FileManager.default.setAttributes([.posixPermissions: writable ? 0o755 : 0o555], ofItemAtPath: url.path)
    }

    /// Downloads the latest snapshot into a new restore folder, as `prepare`
    /// does after removing an earlier one, and stands in for the JS import.
    private func prepare() async throws -> ICloudBackupRestoreDirectory {
        try? FileManager.default.removeItem(at: restoreRoot)
        let keys = BackupKeyRing(storage: keychain)
        let offers = try await ICloudBackupRestoreSource.offers(remote: remote, keys: keys)
        let directory = ICloudBackupRestoreDirectory(root: restoreRoot)
        try directory.create()
        _ = try await ICloudBackupRestoreSource.extract(
            snapshotID: XCTUnwrap(offers.first).snapshotID, maxSchemaVersion: 22, remote: remote, keys: keys, directory: directory, freeSpace: { .max },
        )
        try FileManager.default.copyItem(at: directory.snapshot, to: directory.restored)
        try FileManager.default.createDirectory(at: database.deletingLastPathComponent(), withIntermediateDirectories: true)
        return directory
    }

    private func placement(willPlaceDatabase: @escaping () throws -> Void = {}) -> ICloudBackupRestorePlacement {
        ICloudBackupRestorePlacement(sets: device.sets, database: database, preserved: preserved, willPlaceDatabase: willPlaceDatabase)
    }

    /// Every file on the device outside the restore folder, by relative path.
    private func deviceFiles() -> [String: Data] {
        let root = device.root.resolvingSymlinksInPath().path + "/"
        var files: [String: Data] = [:]
        let enumerator = FileManager.default.enumerator(at: device.root, includingPropertiesForKeys: [.isRegularFileKey])
        while let url = enumerator?.nextObject() as? URL {
            let path = url.resolvingSymlinksInPath().path.replacingOccurrences(of: root, with: "")
            guard !path.hasPrefix("Restore/"), (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
            else { continue }
            files[path] = try? Data(contentsOf: url)
        }
        return files
    }

    private func file(_ setID: String, _ name: String) -> Data? {
        try? Data(contentsOf: device.set(setID).directory.appendingPathComponent(name))
    }

    /// The retry places the database and every file; the device's own photo
    /// under a backed-up name is kept in the preserved slot, never lost.
    private func assertRetryCompletes(line: UInt = #line) async throws {
        let result = try await placement().install(prepare())
        XCTAssertEqual(try Data(contentsOf: database), Data("records".utf8), line: line)
        for (index, photo) in photos.enumerated() {
            XCTAssertEqual(file("mealPhotos", photo), Data("meal \(index)".utf8), line: line)
        }
        XCTAssertEqual(file("recordings", recording), Data("voice".utf8), line: line)
        XCTAssertEqual(file("mealPhotos", deviceOnly), Data("device only".utf8), line: line)
        XCTAssertEqual(
            try Data(contentsOf: preserved.appendingPathComponent("mealPhotos/\(photos[1])")), Data("device meal".utf8), line: line,
        )
        XCTAssertEqual(result.placedFiles + result.unchangedFiles, photos.count + 1, line: line)
    }

    func testAFailureAfterSomeFilesPutTheDeviceBack() async throws {
        let directory = try await prepare()
        let before = deviceFiles()
        // The photos sort first and are placed; the recordings folder refuses its file.
        setWritable(device.set("recordings").directory, false)
        XCTAssertThrowsError(try placement().install(directory)) { error in
            XCTAssertNotEqual(error as? ICloudBackupRestoreError, .stoppedPartway)
            XCTAssertEqual(ICloudBackupStoreError(error).failure, .failed, "the screen says the iPhone is unchanged")
        }
        XCTAssertEqual(deviceFiles(), before, "every placed file went back and the moved photo returned")
        XCTAssertFalse(FileManager.default.fileExists(atPath: preserved.path), "the empty preserved slot is gone")
        setWritable(device.set("recordings").directory, true)
        try await assertRetryCompletes()
    }

    func testLosingTheDatabaseRacePutsTheDeviceBack() async throws {
        let directory = try await prepare()
        let before = deviceFiles()
        let competitor = Data("other records".utf8)
        XCTAssertThrowsError(try placement { try competitor.write(to: self.database) }.install(directory)) { error in
            XCTAssertEqual(error as? ICloudBackupRestoreError, .databasePresent)
        }
        XCTAssertEqual(try Data(contentsOf: database), competitor, "the database that won is never replaced")
        var after = deviceFiles()
        after["Library/orot-secure.db"] = nil
        XCTAssertEqual(after, before, "all files went back")
        // Whatever created that database is gone before the person retries.
        try FileManager.default.removeItem(at: database)
        try await assertRetryCompletes()
    }

    func testAnUndoThatCannotFinishReportsTheStopAndTheRetryContinues() async throws {
        let directory = try await prepare()
        let photoFolder = device.set("mealPhotos").directory
        XCTAssertThrowsError(try placement {
            self.setWritable(photoFolder, false)
            throw ICloudBackupFailure.failed
        }.install(directory)) { error in
            XCTAssertEqual(error as? ICloudBackupRestoreError, .stoppedPartway)
        }
        // What `stoppedPartway` says: files placed, the device's photo kept aside, no database.
        XCTAssertFalse(FileManager.default.fileExists(atPath: database.path))
        for (index, photo) in photos.enumerated() {
            XCTAssertEqual(file("mealPhotos", photo), Data("meal \(index)".utf8))
        }
        XCTAssertEqual(try Data(contentsOf: preserved.appendingPathComponent("mealPhotos/\(photos[1])")), Data("device meal".utf8))
        XCTAssertEqual(file("mealPhotos", deviceOnly), Data("device only".utf8))
        setWritable(photoFolder, true)
        try await assertRetryCompletes()
    }

    func testUndoNeverReplacesAFileThatAppearedInStaging() async throws {
        let directory = try await prepare()
        let staged = directory.files.appendingPathComponent("mealPhotos/\(photos[0])")
        let foreign = Data("new synthetic staging file".utf8)
        XCTAssertThrowsError(try placement {
            try foreign.write(to: staged, options: .withoutOverwriting)
            throw ICloudBackupFailure.failed
        }.install(directory)) { error in
            XCTAssertEqual(error as? ICloudBackupRestoreError, .stoppedPartway)
        }
        XCTAssertEqual(try Data(contentsOf: staged), foreign)
        XCTAssertEqual(file("mealPhotos", photos[0]), Data("meal 0".utf8))
        XCTAssertEqual(file("mealPhotos", photos[1]), Data("device meal".utf8))
        XCTAssertFalse(FileManager.default.fileExists(atPath: database.path))
    }

    func testBatchNeverOverwritesAnExistingPreservedFile() async throws {
        let directory = try await prepare()
        let occupied = preserved.appendingPathComponent("mealPhotos/\(photos[1])")
        try FileManager.default.createDirectory(at: occupied.deletingLastPathComponent(), withIntermediateDirectories: true)
        let earlierPreserved = Data("an earlier synthetic original".utf8)
        try earlierPreserved.write(to: occupied, options: .withoutOverwriting)
        let before = deviceFiles()
        XCTAssertThrowsError(try placement().install(directory))
        XCTAssertEqual(deviceFiles(), before)
        XCTAssertEqual(try Data(contentsOf: occupied), earlierPreserved)
        for (index, photo) in photos.enumerated() {
            XCTAssertEqual(
                try Data(contentsOf: directory.files.appendingPathComponent("mealPhotos/\(photo)")),
                Data("meal \(index)".utf8),
            )
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: database.path))
    }

    func testCompleteUndoOnlyRemovesEmptyPreservedDirectories() async throws {
        let directory = try await prepare()
        let before = deviceFiles()
        let foreign = preserved.appendingPathComponent("unrelated/foreign.bin")
        let bytes = Data("foreign synthetic contents".utf8)
        XCTAssertThrowsError(try placement {
            try FileManager.default.createDirectory(at: foreign.deletingLastPathComponent(), withIntermediateDirectories: true)
            try bytes.write(to: foreign, options: .withoutOverwriting)
            throw ICloudBackupFailure.failed
        }.install(directory)) { error in
            XCTAssertNotEqual(error as? ICloudBackupRestoreError, .stoppedPartway)
        }
        XCTAssertEqual(try Data(contentsOf: foreign), bytes)
        XCTAssertFalse(FileManager.default.fileExists(atPath: preserved.appendingPathComponent("mealPhotos").path))
        var after = deviceFiles()
        after["PreservedBeforeRestore/slot/unrelated/foreign.bin"] = nil
        XCTAssertEqual(after, before)
    }
}
