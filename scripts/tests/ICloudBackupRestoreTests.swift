import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Shipping restore source and placement against an in-memory server and two
/// temporary app containers: the device that backed up and the one that
/// restores. No CloudKit, Keychain or real app data is used.
final class ICloudBackupRestoreTests: XCTestCase {
    private var source: ICloudBackupTestContainer!
    private var device: ICloudBackupTestContainer!
    private let remote = ICloudBackupTestRemote()
    private let keychain = ICloudBackupTestKeychain()
    private let recording = "\(UUID().uuidString).m4a"
    private let photo = "\(UUID().uuidString.lowercased()).jpg"

    override func setUpWithError() throws {
        source = try ICloudBackupTestContainer()
        device = try ICloudBackupTestContainer()
    }

    override func tearDown() {
        source.remove()
        device.remove()
    }

    private var keys: BackupKeyRing {
        BackupKeyRing(storage: keychain)
    }

    private var database: URL {
        device.root.appendingPathComponent("Library/orot-secure.db")
    }

    private var preserved: URL {
        device.root.appendingPathComponent("PreservedBeforeRestore/slot")
    }

    private func backUp(_ bytes: Data = Data("db".utf8)) async throws {
        try source.write("recordings", recording, Data("voice".utf8))
        try source.write("mealPhotos", photo, Data("meal".utf8))
        let staging = source.staging()
        _ = try await ICloudBackupEngine(
            remote: remote, keys: keys, sets: source.sets, staging: staging,
            ledgerURL: source.root.appendingPathComponent("ledger.json"), deviceLabel: "iPhone", now: { self.remote.now },
        ).run(source.exportDatabase(staging, bytes), adoptAccount: false)
    }

    private func latestID() async throws -> String {
        let offers = try await ICloudBackupRestoreSource.offers(remote: remote, keys: keys)
        return try XCTUnwrap(offers.first).snapshotID
    }

    /// Downloads the latest snapshot and stands in for the JavaScript import
    /// by copying the snapshot copy to the restored name.
    private func prepare(freeSpace: Int64 = .max) async throws -> ICloudBackupRestoreDirectory {
        let directory = ICloudBackupRestoreDirectory(root: device.root.appendingPathComponent("Restore/token"))
        try directory.create()
        _ = try await ICloudBackupRestoreSource.extract(
            snapshotID: latestID(), maxSchemaVersion: 22, remote: remote, keys: keys, directory: directory, freeSpace: { freeSpace },
        )
        try FileManager.default.copyItem(at: directory.snapshot, to: directory.restored)
        try FileManager.default.createDirectory(at: database.deletingLastPathComponent(), withIntermediateDirectories: true)
        return directory
    }

    private func placement() -> ICloudBackupRestorePlacement {
        ICloudBackupRestorePlacement(sets: device.sets, database: database, preserved: preserved)
    }

    private func assertFailure(_ expected: ICloudBackupFailure, _ body: () async throws -> some Any, line: UInt = #line) async {
        do {
            _ = try await body()
            XCTFail("expected \(expected)", line: line)
        } catch {
            XCTAssertEqual(ICloudBackupStoreError(error).failure, expected, line: line)
        }
    }

    func testOffersListNewestFirstWithKeyAvailability() async throws {
        try await backUp()
        remote.now = remote.now.addingTimeInterval(60)
        try source.write("recordings", "\(UUID().uuidString).caf", Data("later".utf8))
        try await backUp(Data("db2".utf8))
        let offers = try await ICloudBackupRestoreSource.offers(remote: remote, keys: keys)
        XCTAssertEqual(offers.count, 2)
        XCTAssertGreaterThan(offers[0].createdAt, offers[1].createdAt)
        XCTAssertTrue(offers.allSatisfy(\.keyAvailable))
        XCTAssertEqual(offers[0].deviceLabel, "iPhone")
        let empty = try await ICloudBackupRestoreSource.offers(remote: remote, keys: BackupKeyRing(storage: ICloudBackupTestKeychain()))
        XCTAssertFalse(empty.contains(where: \.keyAvailable), "a device without the backup key cannot open them")
    }

    func testMissingBackupKeyFailsBeforeAnyDownload() async throws {
        try await backUp()
        let id = try await latestID()
        let directory = ICloudBackupRestoreDirectory(root: device.root.appendingPathComponent("Restore/token"))
        try directory.create()
        await assertFailure(.keyUnavailable) {
            try await ICloudBackupRestoreSource.extract(
                snapshotID: id, maxSchemaVersion: 22, remote: remote, keys: BackupKeyRing(storage: ICloudBackupTestKeychain()),
                directory: directory, freeSpace: { .max },
            )
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.snapshot.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.files.path))
    }

    func testTooLittleSpaceFailsBeforeTheDatabaseDownload() async throws {
        try await backUp()
        await assertFailure(.deviceStorage) { try await self.prepare(freeSpace: 1024) }
        XCTAssertFalse(FileManager.default.fileExists(atPath: database.path))
    }

    func testRestorePlacesFilesThenTheDatabase() async throws {
        try await backUp(Data("records".utf8))
        let directory = try await prepare()
        let result = try placement().install(directory)
        XCTAssertEqual(result, ICloudBackupRestoreResult(placedFiles: 2))
        XCTAssertEqual(try Data(contentsOf: database), Data("records".utf8))
        XCTAssertEqual(try Data(contentsOf: device.set("recordings").directory.appendingPathComponent(recording)), Data("voice".utf8))
        XCTAssertEqual(try Data(contentsOf: device.set("mealPhotos").directory.appendingPathComponent(photo)), Data("meal".utf8))
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.restored.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: preserved.path), "nothing was moved aside")
    }

    func testDeviceFilesAreNeverOverwritten() async throws {
        try await backUp()
        let directory = try await prepare()
        try device.write("recordings", recording, Data("voice".utf8))
        try device.write("mealPhotos", photo, Data("other meal".utf8))
        let kept = UUID().uuidString.lowercased() + ".jpg"
        try device.write("mealPhotos", kept, Data("device only".utf8))
        try Data("orphan".utf8).write(to: URL(fileURLWithPath: database.path + "-wal"))

        let result = try placement().install(directory)
        XCTAssertEqual(result.placedFiles, 1)
        XCTAssertEqual(result.unchangedFiles, 1, "the same recording stays as it is")
        XCTAssertEqual(result.movedAsideFiles, 1)
        XCTAssertTrue(result.preserved)
        XCTAssertEqual(try Data(contentsOf: preserved.appendingPathComponent("mealPhotos/\(photo)")), Data("other meal".utf8))
        XCTAssertEqual(try Data(contentsOf: preserved.appendingPathComponent("database/orot-secure.db-wal")), Data("orphan".utf8))
        XCTAssertFalse(FileManager.default.fileExists(atPath: database.path + "-wal"))
        XCTAssertEqual(try Data(contentsOf: device.set("mealPhotos").directory.appendingPathComponent(kept)), Data("device only".utf8))
        XCTAssertEqual(try Data(contentsOf: device.set("mealPhotos").directory.appendingPathComponent(photo)), Data("meal".utf8))
    }

    func testAnExistingDatabaseStopsTheRestoreBeforeAnyChange() async throws {
        try await backUp()
        let directory = try await prepare()
        try Data("device records".utf8).write(to: database)
        XCTAssertThrowsError(try placement().install(directory)) { error in
            XCTAssertEqual(error as? ICloudBackupRestoreError, .databasePresent)
        }
        XCTAssertEqual(try Data(contentsOf: database), Data("device records".utf8))
        XCTAssertFalse(FileManager.default.fileExists(atPath: device.set("recordings").directory.appendingPathComponent(recording).path))
    }

    func testFilesOfUnknownSetsAndNamesAreSkipped() async throws {
        try await backUp()
        let directory = try await prepare()
        let unknown = directory.files.appendingPathComponent("futureSet")
        try FileManager.default.createDirectory(at: unknown, withIntermediateDirectories: true)
        try Data("new".utf8).write(to: unknown.appendingPathComponent("item.bin"))
        try Data("odd".utf8).write(to: directory.files.appendingPathComponent("recordings/notes.txt"))
        let result = try placement().install(directory)
        XCTAssertEqual(result.skippedFiles, 2)
        XCTAssertEqual(result.placedFiles, 2)
    }

    func testAnUnfinishedImportIsRefused() async throws {
        try await backUp()
        let directory = try await prepare()
        try Data().write(to: URL(fileURLWithPath: directory.restored.path + "-wal"))
        XCTAssertThrowsError(try placement().install(directory)) { error in
            XCTAssertEqual(error as? ICloudBackupRestoreError, .restoredDatabaseInvalid)
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: database.path))
    }

    func testPreservedSlotNamesSortByTime() {
        let first = ICloudBackupRestorer.slotName(Date(timeIntervalSince1970: 1_800_000_000))
        let later = ICloudBackupRestorer.slotName(Date(timeIntervalSince1970: 1_800_000_060))
        XCTAssertEqual(first, "20270115-080000")
        XCTAssertLessThan(first, later)
    }
}
