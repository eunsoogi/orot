import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// A restore refuses a backup this app version cannot read before the payload
/// is downloaded, and names a damaged backup as damaged. Runs against the
/// in-memory server; no CloudKit, Keychain or real app data is used.
final class ICloudBackupRestoreVersionTests: XCTestCase {
    private var source: ICloudBackupTestContainer!
    private var device: ICloudBackupTestContainer!
    private let remote = ICloudBackupTestRemote()
    private let keychain = ICloudBackupTestKeychain()
    private let appSchemaVersion = 22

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

    private var directory: ICloudBackupRestoreDirectory {
        ICloudBackupRestoreDirectory(root: device.root.appendingPathComponent("Restore/token"))
    }

    /// Backs up one file and the database, and returns the snapshot ID.
    private func backUp(schemaVersion: Int = 22) async throws -> String {
        try source.write("recordings", "\(UUID().uuidString).m4a", Data("voice".utf8))
        let staging = source.staging()
        _ = try await ICloudBackupEngine(
            remote: remote, keys: keys, sets: source.sets, staging: staging,
            ledgerURL: source.root.appendingPathComponent("ledger.json"), deviceLabel: "iPhone", now: { self.remote.now },
        ).run(source.exportDatabase(staging, Data("db".utf8), schemaVersion: schemaVersion), adoptAccount: false)
        // Backup cleanup reads manifests too; only the restore's downloads count.
        remote.downloadedManifests = []
        remote.downloadedBlobs = []
        return try XCTUnwrap(remote.snapshotRecords.keys.first)
    }

    private func extract(_ snapshotID: String) async throws {
        try directory.create()
        _ = try await ICloudBackupRestoreSource.extract(
            snapshotID: snapshotID, maxSchemaVersion: appSchemaVersion, remote: remote, keys: keys,
            directory: directory, freeSpace: { .max },
        )
    }

    private func assertRestoreError(
        _ expected: ICloudBackupRestoreError,
        _ snapshotID: String,
        line: UInt = #line,
    ) async {
        do {
            try await extract(snapshotID)
            XCTFail("expected \(expected)", line: line)
        } catch {
            XCTAssertEqual(error as? ICloudBackupRestoreError, expected, line: line)
            XCTAssertEqual((error as? ICloudBackupRestoreError)?.bridgeCode, "\(expected)", line: line)
        }
    }

    /// Replaces the stored manifest with an edited copy sealed the same way.
    private func rewriteManifest(_ snapshotID: String, _ edit: (inout [String: Any]) -> Void) throws {
        let record = try XCTUnwrap(remote.snapshotRecords[snapshotID])
        let blobID = ICloudBackupNames.manifestBlobID(snapshotID: snapshotID)
        let work = device.root.appendingPathComponent("manifest-edit", isDirectory: true)
        try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: work) }
        let sealed = work.appendingPathComponent("sealed")
        let plain = work.appendingPathComponent("plain")
        try record.manifest.write(to: sealed)
        _ = try BackupEnvelope.decrypt(source: sealed, destination: plain, expectedBlobID: blobID) {
            try self.keys.key(for: $0)?.key
        }
        var json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: plain)) as? [String: Any])
        edit(&json)
        let edited = work.appendingPathComponent("edited")
        try JSONSerialization.data(withJSONObject: json).write(to: edited)
        let material = try XCTUnwrap(keys.key(for: record.snapshot.keyID))
        let resealed = work.appendingPathComponent("resealed")
        _ = try BackupEnvelope.encrypt(
            source: edited, destination: resealed, blobID: blobID, backupKey: material.key, keyID: material.keyID,
        )
        remote.snapshotRecords[snapshotID] = try (record.snapshot, Data(contentsOf: resealed))
    }

    private func assertNothingStaged(line: UInt = #line) {
        XCTAssertEqual(remote.downloadedBlobs, [], "no payload was downloaded", line: line)
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.snapshot.path), line: line)
        let files = (try? FileManager.default.contentsOfDirectory(atPath: directory.files.path)) ?? []
        XCTAssertEqual(files, [], line: line)
    }

    func testANewerSchemaOnTheSnapshotRecordFailsBeforeAnyDownload() async throws {
        let id = try await backUp(schemaVersion: appSchemaVersion + 1)
        await assertRestoreError(.newerSchema, id)
        XCTAssertEqual(remote.downloadedManifests, [], "the manifest was not downloaded either")
        assertNothingStaged()
    }

    func testANewerManifestVersionFailsBeforeThePayload() async throws {
        let id = try await backUp()
        try rewriteManifest(id) { manifest in
            manifest["version"] = ICloudBackupManifest.currentVersion + 1
            manifest["database"] = nil
        }
        await assertRestoreError(.newerSchema, id)
        XCTAssertEqual(remote.downloadedManifests, [id])
        assertNothingStaged()
    }

    func testANewerSchemaInTheManifestFailsBeforeThePayload() async throws {
        let id = try await backUp()
        try rewriteManifest(id) { $0["schemaVersion"] = self.appSchemaVersion + 1 }
        await assertRestoreError(.newerSchema, id)
        assertNothingStaged()
    }

    func testAnUnreadableManifestVersionIsDamagedAndDownloadsNothingElse() async throws {
        let id = try await backUp()
        try rewriteManifest(id) { $0["version"] = "one" }
        await assertRestoreError(.damaged, id)
        assertNothingStaged()
    }

    func testOlderManifestVersionsAreDamagedBeforeThePayload() async throws {
        let id = try await backUp()
        for version in [0, -1] {
            try rewriteManifest(id) { $0["version"] = version }
            await assertRestoreError(.damaged, id)
            assertNothingStaged()
        }
    }

    func testATruncatedManifestEnvelopeIsDamagedBeforeThePayload() async throws {
        let id = try await backUp()
        let record = try XCTUnwrap(remote.snapshotRecords[id])
        // Keep the header intact so the envelope fails on the truncated ciphertext.
        remote.snapshotRecords[id] = (record.snapshot, Data(record.manifest.dropLast()))
        await assertRestoreError(.damaged, id)
        assertNothingStaged()
    }

    func testANewerManifestEnvelopeVersionFailsBeforeThePayload() async throws {
        let id = try await backUp()
        let record = try XCTUnwrap(remote.snapshotRecords[id])
        var sealed = record.manifest
        sealed[BackupEnvelopeHeader.magic.count] = BackupEnvelopeHeader.version + 1
        remote.snapshotRecords[id] = (record.snapshot, sealed)
        await assertRestoreError(.newerSchema, id)
        assertNothingStaged()
    }

    func testAManifestEnvelopeThatFailsAuthenticationIsDamaged() async throws {
        let id = try await backUp()
        let record = try XCTUnwrap(remote.snapshotRecords[id])
        var sealed = record.manifest
        sealed[sealed.count - 1] ^= 0xFF
        remote.snapshotRecords[id] = (record.snapshot, sealed)
        await assertRestoreError(.damaged, id)
        assertNothingStaged()
    }

    func testADamagedFileIsDamagedAndLeavesNoCopy() async throws {
        let id = try await backUp()
        let file = try XCTUnwrap(remote.parts.keys.first { !$0.hasPrefix("db-") && !$0.hasPrefix("manifest") })
        var stored = try XCTUnwrap(remote.parts[file])
        stored[stored.count - 1][stored[stored.count - 1].count - 1] ^= 0xFF
        remote.parts[file] = stored
        await assertRestoreError(.damaged, id)
        let placed = FileManager.default.enumerator(atPath: directory.files.path)?.allObjects as? [String] ?? []
        XCTAssertFalse(placed.contains { $0.hasSuffix(".m4a") }, "the damaged file was not kept")
    }

    func testOtherFailuresKeepTheirCodes() {
        XCTAssertEqual(
            ICloudBackupStoreError(ICloudBackupRestoreError.reading(ICloudBackupFailure.network)).failure, .network,
        )
        XCTAssertEqual(
            ICloudBackupStoreError(ICloudBackupRestoreError.reading(BackupEnvelopeError.keyUnavailable)).failure,
            .keyUnavailable,
        )
        XCTAssertNil(ICloudBackupRestoreError.databasePresent.bridgeCode)
    }

    func testManifestVersionsAreReadBeforeTheLayout() throws {
        let decode = { (json: [String: Any]) in
            try ICloudBackupManifest.decode(JSONSerialization.data(withJSONObject: json))
        }
        XCTAssertThrowsError(try decode(["version": ICloudBackupManifest.currentVersion + 1])) {
            XCTAssertEqual($0 as? ICloudBackupManifestError, .unsupportedVersion)
        }
        XCTAssertThrowsError(try decode(["version": 0])) {
            XCTAssertEqual($0 as? ICloudBackupManifestError, .invalidContent)
        }
        XCTAssertThrowsError(try decode(["files": []])) {
            XCTAssertEqual($0 as? ICloudBackupManifestError, .invalidContent)
        }
    }
}
