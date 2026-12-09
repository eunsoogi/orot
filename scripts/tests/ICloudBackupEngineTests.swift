import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Shipping backup engine against an in-memory server: what is uploaded, when a
/// snapshot commits, and what a restore reads back. No CloudKit, Keychain or
/// real app data is used.
final class ICloudBackupEngineTests: XCTestCase {
    private var container: ICloudBackupTestContainer!
    private let remote = ICloudBackupTestRemote()
    private let keychain = ICloudBackupTestKeychain()

    override func setUpWithError() throws {
        container = try ICloudBackupTestContainer()
    }

    override func tearDown() {
        container.remove()
    }

    private var ledgerURL: URL {
        container.root.appendingPathComponent("ledger.json")
    }

    private func engine(_ staging: ICloudBackupStaging? = nil) -> ICloudBackupEngine {
        ICloudBackupEngine(
            remote: remote, keys: BackupKeyRing(storage: keychain), sets: container.sets,
            staging: staging ?? container.staging(), ledgerURL: ledgerURL, deviceLabel: "iPhone", now: { self.remote.now },
        )
    }

    private func backUp(_ database: Data = Data("db".utf8), staging: ICloudBackupStaging? = nil, adopt: Bool = false) async throws -> ICloudBackupRunResult {
        let staging = staging ?? container.staging()
        return try await engine(staging).run(container.exportDatabase(staging, database), adoptAccount: adopt)
    }

    private func reader() -> ICloudBackupSnapshotReader {
        ICloudBackupSnapshotReader(remote: remote, keys: BackupKeyRing(storage: keychain), staging: container.staging())
    }

    private func latest() throws -> ICloudBackupSnapshot {
        try XCTUnwrap(remote.snapshotRecords.values.map(\.snapshot).max { $0.createdAt < $1.createdAt })
    }

    private func assertFailure(_ expected: ICloudBackupFailure, _ body: () async throws -> some Any, line: UInt = #line) async {
        do {
            _ = try await body()
            XCTFail("expected \(expected)", line: line)
        } catch {
            XCTAssertEqual(ICloudBackupStoreError(error).failure, expected, line: line)
        }
    }

    func testMealPhotosRecordingsAndDocumentsRestoreWithCountsAndBytes() async throws {
        let meals = (0 ..< 2).map { _ in (0 ..< 3).map { _ in UUID().uuidString.lowercased() } }
        for (meal, photos) in meals.enumerated() {
            for (index, photo) in photos.enumerated() {
                try container.write("mealPhotos", "\(photo).jpg", Data("display \(meal)-\(index)".utf8))
                try container.write("mealPhotos", "\(photo).thumb.jpg", Data("thumb \(meal)-\(index)".utf8))
            }
        }
        let recording = UUID().uuidString
        try container.write("recordings", "\(recording).m4a", Data("voice".utf8))
        try container.write("medicalDocuments", "\(UUID().uuidString).pdf", Data("report".utf8))
        try container.write("mealPhotos", ".pending-delete-\(meals[0][0]).jpg", Data("deleted".utf8))
        try container.write("mealPhotos", ".recovery-\(meals[0][1]).jpg", Data("recovery".utf8))
        try container.write("recordings", "notes.txt", Data("other".utf8))
        // Photo order lives in the database; the snapshot carries it byte for byte.
        let database = try JSONEncoder().encode(meals)

        let result = try await backUp(database)
        XCTAssertFalse(FileManager.default.fileExists(atPath: container.staging().directory.path), "staging is emptied")
        XCTAssertEqual(result.uploadedBlobs, 14)
        XCTAssertEqual(result.cleanup, .done)
        let manifest = try await reader().manifest(of: latest())
        XCTAssertEqual(manifest.files.count, 14)
        let restored = container.root.appendingPathComponent("Restored")
        try await reader().extractFiles(manifest, into: restored)
        try await reader().extractDatabase(manifest, to: restored.appendingPathComponent("db"))

        let order = try JSONDecoder().decode([[String]].self, from: Data(contentsOf: restored.appendingPathComponent("db")))
        XCTAssertEqual(order, meals, "photo count and order per meal")
        for (meal, photos) in order.enumerated() {
            for (index, photo) in photos.enumerated() {
                let folder = restored.appendingPathComponent("mealPhotos")
                XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent("\(photo).jpg")), Data("display \(meal)-\(index)".utf8))
                XCTAssertEqual(try Data(contentsOf: folder.appendingPathComponent("\(photo).thumb.jpg")), Data("thumb \(meal)-\(index)".utf8))
            }
        }
        let names = try FileManager.default.contentsOfDirectory(atPath: restored.appendingPathComponent("mealPhotos").path)
        XCTAssertEqual(names.count, 12, "pending-delete and recovery copies are not backed up")
        XCTAssertEqual(try Data(contentsOf: restored.appendingPathComponent("recordings/\(recording).m4a")), Data("voice".utf8))
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: restored.appendingPathComponent("medicalDocuments").path).count, 1)
        XCTAssertEqual(manifest.database.snapshotKey, "snapshot-key")
    }

    func testLaterBackupsUploadOnlyNewFilesAndTrustTheServerNotTheLedger() async throws {
        try container.write("recordings", "\(UUID().uuidString).m4a", Data("one".utf8))
        try container.write("recordings", "\(UUID().uuidString).caf", Data("one".utf8))
        let first = try await backUp()
        XCTAssertEqual(first.uploadedBlobs, 1, "identical contents are stored once")
        XCTAssertEqual(remote.verifiers.count, 1)
        try container.write("mealPhotos", "\(UUID().uuidString).jpg", Data("two".utf8))
        try FileManager.default.removeItem(at: ledgerURL)
        let second = try await backUp()
        XCTAssertEqual(second.uploadedBlobs, 1)
        XCTAssertEqual(second.reusedBlobs, 1)
        XCTAssertEqual(remote.verifiers.count, 1, "the key check is saved once")
        let fileBlob = try XCTUnwrap(remote.blobRecords.keys.first { $0.hasPrefix("f-") && remote.uploads[0].contains($0) })
        remote.blobRecords[fileBlob] = nil
        let third = try await backUp()
        XCTAssertEqual(third.uploadedBlobs, 1, "a blob missing on the server is uploaded again")
    }

    func testNothingCommitsWhenAnUploadFailsOrABlobDisappearsBeforeCommit() async throws {
        try container.write("recordings", "\(UUID().uuidString).m4a", Data("voice".utf8))
        remote.failUploads = true
        await assertFailure(.network) { try await self.backUp() }
        XCTAssertTrue(remote.snapshotRecords.isEmpty)
        remote.failUploads = false
        _ = try await backUp()
        let recordingBlob = try XCTUnwrap(remote.blobRecords.keys.first { $0.hasPrefix("f-") })
        remote.dropBeforeCommit = [recordingBlob]
        await assertFailure(.retryLater) { try await self.backUp() }
        XCTAssertEqual(remote.snapshotRecords.count, 1, "the failed run commits nothing")
        XCTAssertTrue(remote.deletedSnapshots.isEmpty, "a failed run deletes nothing")
    }

    func testAnotherAccountOrAMissingKeyStopsTheRun() async throws {
        _ = try await backUp()
        remote.accountID = "account-b"
        await assertFailure(.accountChanged) { try await self.backUp() }
        _ = try await backUp(adopt: true)
        XCTAssertEqual(ICloudBackupLedger.load(from: ledgerURL).accountID, "account-b")
        keychain.items = []
        await assertFailure(.keyUnavailable) { try await self.backUp() }
    }

    func testAChosenAccountStaysChosenUntilASnapshotCommitsThere() async throws {
        try container.write("recordings", "\(UUID().uuidString).m4a", Data("voice".utf8))
        _ = try await backUp()
        remote.accountID = "account-b"
        remote.failUploads = true
        await assertFailure(.network) { try await self.backUp(adopt: true) }
        XCTAssertEqual(ICloudBackupLedger.load(from: ledgerURL).adoptedAccountID, "account-b", "the choice outlives the failed run")
        remote.failUploads = false
        _ = try await backUp()
        var ledger = ICloudBackupLedger.load(from: ledgerURL)
        XCTAssertEqual(ledger.accountID, "account-b")
        XCTAssertNil(ledger.adoptedAccountID, "a commit makes the choice the baseline")
        remote.accountID = "account-c"
        await assertFailure(.accountChanged) { try await self.backUp() }
        XCTAssertThrowsError(try ledger.admit(account: "account-c", adopt: false), "a choice covers only the chosen account")
    }

    func testFilesTooLargeForOneSaveAreLeftOutAndReported() async throws {
        // At 16-byte parts a blob may have 399 parts: 6384 bytes of ciphertext.
        let small = UUID().uuidString
        try container.write("recordings", "\(small).m4a", Data("voice".utf8))
        try container.write("recordings", "\(UUID().uuidString).m4a", Data(repeating: 1, count: 6400))
        try container.write("recordings", "\(UUID().uuidString).caf", Data(repeating: 2, count: 6380))
        for _ in 0 ..< 2 {
            let result = try await backUp(staging: container.staging(partSize: 16))
            XCTAssertEqual(result.skippedFiles, 2, "the same files are left out again without failing the run")
            let manifest = try await reader().manifest(of: latest())
            XCTAssertEqual(manifest.files.map(\.name), ["\(small).m4a"])
        }
        XCTAssertLessThanOrEqual(remote.uploadRecordCounts.max() ?? 0, ICloudBackupEngine.maxRecordsPerSave)
        XCTAssertEqual(remote.blobRecords.values.filter { $0.blob.kind == .file }.count, 1)
    }

    func testTheReportedFileLimitIsThe399PartBound() {
        // The settings copy formats this value as "12.5GB"; the JS copy test
        // pins the same 399 parts of 32 MiB.
        XCTAssertEqual(ICloudBackupEngine.maxFileBytes, 13_388_218_368)
    }

    func testFilesAreStagedInBatchesThatFitTheFreeSpace() async throws {
        for index in 0 ..< 4 {
            try container.write("recordings", "\(UUID().uuidString).m4a", Data(repeating: UInt8(index), count: 1000))
        }
        let roomForOne = container.staging(partSize: 300).spaceNeeded(forPlainSize: 1000)
        let folder = container.root.appendingPathComponent("Staging")
        // Free space shrinks by what is staged, leaving room for one file at a time.
        let staging = container.staging(freeSpace: {
            let staged = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.fileSizeKey])) ?? [])
                .filter { $0.lastPathComponent != "database-snapshot.db" }
                .compactMap { try? $0.resourceValues(forKeys: [.fileSizeKey]).fileSize }
            return roomForOne + 100 - Int64(staged.reduce(0, +))
        }, partSize: 300)
        let result = try await backUp(staging: staging)
        XCTAssertEqual(result.uploadedBlobs, 4)
        XCTAssertGreaterThan(remote.uploads.count, 2, "uploaded in several batches")
        XCTAssertTrue(remote.blobRecords.values.contains { $0.blob.partCount == 4 }, "large files are split into parts")
        let manifest = try await reader().manifest(of: latest())
        try await reader().extractFiles(manifest, into: container.root.appendingPathComponent("Restored"))

        let tiny = container.staging(freeSpace: { 10 })
        try container.write("recordings", "\(UUID().uuidString).m4a", Data("new".utf8))
        await assertFailure(.deviceStorage) { try await self.backUp(staging: tiny) }
    }

    func testALargeFileNeverPushesASaveOverTheRecordLimit() async throws {
        // Each file seals to 139 parts of 16 bytes: two fit below the batch
        // threshold, and a third would make one save of 420 records.
        for index in 0 ..< 3 {
            try container.write("recordings", "\(UUID().uuidString).m4a", Data(repeating: UInt8(index), count: 2060))
        }
        let result = try await backUp(staging: container.staging(partSize: 16))
        XCTAssertEqual(result.uploadedBlobs, 3)
        XCTAssertEqual(remote.blobRecords.values.filter { $0.blob.kind == .file }.map(\.blob.partCount), [139, 139, 139])
        XCTAssertLessThanOrEqual(remote.uploadRecordCounts.max() ?? 0, 400, "CloudKit saves at most 400 records")
    }
}
