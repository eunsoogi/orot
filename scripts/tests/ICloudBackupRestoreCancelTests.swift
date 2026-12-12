import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Passes calls to the in-memory server and runs `afterBlob` after each blob
/// download, where a test cancels the restore partway.
private final class CancellingRemote: ICloudBackupRemote {
    let base: ICloudBackupTestRemote
    var downloadedBlobs = 0
    var snapshotReads = 0
    var afterSnapshots: () -> Void = {}
    var afterBlob: () -> Void = {}

    init(_ base: ICloudBackupTestRemote) {
        self.base = base
    }

    var accountID: String {
        base.accountID
    }

    func keyVerifiers() async throws -> [BackupKeyVerifier] {
        try await base.keyVerifiers()
    }

    func existingBlobs(_ blobIDs: [String]) async throws -> [String: ICloudBackupBlob] {
        try await base.existingBlobs(blobIDs)
    }

    func upload(_ blobs: [ICloudBackupStagedBlob]) async throws {
        try await base.upload(blobs)
    }

    func commit(_ snapshot: ICloudBackupSnapshot, manifest: URL, keyCheck: BackupKeyVerifier?) async throws {
        try await base.commit(snapshot, manifest: manifest, keyCheck: keyCheck)
    }

    func snapshots() async throws -> [ICloudBackupSnapshot] {
        snapshotReads += 1
        let snapshots = try await base.snapshots()
        afterSnapshots()
        return snapshots
    }

    func blobs() async throws -> [(blob: ICloudBackupBlob, created: Date)] {
        try await base.blobs()
    }

    func downloadManifest(_ snapshotID: String, to destination: URL) async throws {
        try await base.downloadManifest(snapshotID, to: destination)
    }

    func downloadBlob(_ blob: ICloudBackupBlob, to destination: URL) async throws {
        try await base.downloadBlob(blob, to: destination)
        downloadedBlobs += 1
        afterBlob()
    }

    func delete(snapshotIDs: [String], blobs: [ICloudBackupBlob]) async throws {
        try await base.delete(snapshotIDs: snapshotIDs, blobs: blobs)
    }
}

/// Cancelling a restore download (#3343): the download stops before the next
/// file and nothing is written outside the restore folder. Real CloudKit
/// cancellation is not covered here.
final class ICloudBackupRestoreCancelTests: XCTestCase {
    private var source: ICloudBackupTestContainer!
    private var device: ICloudBackupTestContainer!
    private let base = ICloudBackupTestRemote()
    private let keychain = ICloudBackupTestKeychain()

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

    private func backUp() async throws -> String {
        try source.write("recordings", "\(UUID().uuidString).m4a", Data("voice".utf8))
        try source.write("mealPhotos", "\(UUID().uuidString.lowercased()).jpg", Data("meal".utf8))
        let staging = source.staging()
        _ = try await ICloudBackupEngine(
            remote: base, keys: keys, sets: source.sets, staging: staging,
            ledgerURL: source.root.appendingPathComponent("ledger.json"), deviceLabel: "iPhone", now: { self.base.now },
        ).run(source.exportDatabase(staging, Data("db".utf8)), adoptAccount: false)
        let offers = try await ICloudBackupRestoreSource.offers(remote: base, keys: keys)
        base.downloadedManifests = []
        return try XCTUnwrap(offers.first).snapshotID
    }

    private func extract(_ remote: CancellingRemote, _ snapshotID: String, _ directory: ICloudBackupRestoreDirectory)
        -> Task<ICloudBackupManifest, Error>
    {
        Task {
            try await ICloudBackupRestoreSource.extract(
                snapshotID: snapshotID, maxSchemaVersion: 22, remote: remote, keys: keys, directory: directory,
                freeSpace: { .max },
            )
        }
    }

    func testACancelAfterTheDatabaseStopsBeforeAnyFile() async throws {
        let snapshotID = try await backUp()
        let remote = CancellingRemote(base)
        let directory = ICloudBackupRestoreDirectory(root: device.root.appendingPathComponent("Restore/token"))
        try directory.create()
        var task: Task<ICloudBackupManifest, Error>?
        remote.afterBlob = { task?.cancel() }
        task = extract(remote, snapshotID, directory)
        do {
            _ = try await task?.value
            XCTFail("expected a cancelled download")
        } catch {
            XCTAssertTrue(error is CancellationError, "\(error)")
        }
        XCTAssertEqual(remote.downloadedBlobs, 1)
        let entries = FileManager.default.enumerator(at: directory.files, includingPropertiesForKeys: nil)?
            .compactMap { $0 as? URL } ?? []
        let placed = entries.filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
        XCTAssertEqual(placed.count, 0)
        // Only the restore folder holds anything; the device sets stay empty.
        for set in device.sets {
            let names = (try? FileManager.default.contentsOfDirectory(atPath: set.directory.path)) ?? []
            XCTAssertEqual(names, [], set.id)
        }
    }

    func testAnUncancelledDownloadStillCompletes() async throws {
        let snapshotID = try await backUp()
        let remote = CancellingRemote(base)
        let directory = ICloudBackupRestoreDirectory(root: device.root.appendingPathComponent("Restore/token"))
        try directory.create()
        let manifest = try await extract(remote, snapshotID, directory).value
        XCTAssertEqual(remote.downloadedBlobs, manifest.files.count + 1)
        XCTAssertTrue(FileManager.default.fileExists(atPath: directory.snapshot.path))
    }

    private var restoreRoot: URL {
        device.root.appendingPathComponent("Restore")
    }

    private func prepare(
        _ tasks: ICloudBackupRestorer.PreparationTasks,
        _ restorer: ICloudBackupRestorer,
        _ remote: CancellingRemote,
        _ snapshotID: String,
        maxSchemaVersion: Int = 22,
        beforeActor: @escaping @Sendable () async -> Void = {},
        afterAccount: @escaping @Sendable () -> Void = {},
    ) throws -> Task<ICloudBackupRestorer.Prepared, Error> {
        let root = restoreRoot
        let keys = keys
        return try XCTUnwrap(tasks.start {
            await beforeActor()
            return try await restorer.prepare(
                snapshotID: snapshotID, maxSchemaVersion: maxSchemaVersion, restoreRoot: { root }, keys: keys,
                makeRemote: { afterAccount(); return remote }, freeSpace: { _ in .max },
            )
        })
    }

    private func assertCancelled(_ task: Task<ICloudBackupRestorer.Prepared, Error>, line: UInt = #line) async {
        do {
            _ = try await task.value
            XCTFail("expected a cancelled preparation", line: line)
        } catch {
            XCTAssertTrue(error is CancellationError, "\(error)", line: line)
        }
    }

    func testCancelBetweenRegistrationAndActorDownloadsNothingAndDoesNotPoisonRetry() async throws {
        let snapshotID = try await backUp()
        let remote = CancellingRemote(base)
        let tasks = ICloudBackupRestorer.PreparationTasks()
        let restorer = ICloudBackupRestorer()
        let (admission, release) = AsyncStream<Void>.makeStream()
        let first = try prepare(tasks, restorer, remote, snapshotID, beforeActor: {
            for await _ in admission {}
        })
        XCTAssertNil(tasks.start { throw ICloudBackupFailure.failed })
        tasks.cancel()
        release.finish()
        await assertCancelled(first)
        XCTAssertEqual(remote.snapshotReads, 0)
        XCTAssertEqual(base.downloadedManifests, [])
        XCTAssertEqual(remote.downloadedBlobs, 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: restoreRoot.path))

        tasks.cancel() // An idle cancel must not stop the next preparation.
        let next = try await prepare(tasks, restorer, remote, snapshotID).value
        XCTAssertEqual(base.downloadedManifests, [snapshotID])
        XCTAssertEqual(remote.downloadedBlobs, next.manifest.files.count + 1)
        await restorer.discard(token: next.token)
    }

    func testCancelDuringAccountClearanceSkipsSnapshotReadAndRemovesTheFolder() async throws {
        let snapshotID = try await backUp()
        let remote = CancellingRemote(base)
        let tasks = ICloudBackupRestorer.PreparationTasks()
        let first = try prepare(tasks, ICloudBackupRestorer(), remote, snapshotID, afterAccount: { tasks.cancel() })

        await assertCancelled(first)
        XCTAssertEqual(remote.snapshotReads, 0)
        XCTAssertEqual(base.downloadedManifests, [])
        XCTAssertEqual(remote.downloadedBlobs, 0)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: restoreRoot.path), [])
    }

    func testCancelDuringSnapshotLookupSkipsTheManifestAndAllFiles() async throws {
        let snapshotID = try await backUp()
        let remote = CancellingRemote(base)
        let tasks = ICloudBackupRestorer.PreparationTasks()
        remote.afterSnapshots = { tasks.cancel() }

        let task = try prepare(tasks, ICloudBackupRestorer(), remote, snapshotID)
        await assertCancelled(task)
        XCTAssertEqual(remote.snapshotReads, 1)
        XCTAssertEqual(base.downloadedManifests, [])
        XCTAssertEqual(remote.downloadedBlobs, 0)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: restoreRoot.path), [])
    }

    func testRegisteredPreparationStillUsesTheSchemaLimitBeforeDownloading() async throws {
        let snapshotID = try await backUp()
        let remote = CancellingRemote(base)
        let tasks = ICloudBackupRestorer.PreparationTasks()
        let task = try prepare(tasks, ICloudBackupRestorer(), remote, snapshotID, maxSchemaVersion: 21)
        do {
            _ = try await task.value
            XCTFail("expected a newer schema")
        } catch {
            XCTAssertEqual(error as? ICloudBackupRestoreError, .newerSchema)
        }
        XCTAssertEqual(base.downloadedManifests, [])
        XCTAssertEqual(remote.downloadedBlobs, 0)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: restoreRoot.path), [])
    }
}
