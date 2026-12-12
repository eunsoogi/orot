import Foundation

/// A database snapshot exported by JavaScript into the staging folder. It is a
/// SQLCipher file encrypted with `snapshotKey`, never with the device key.
struct ICloudBackupDatabaseSnapshot {
    let url: URL
    let snapshotKey: String
    let schemaVersion: Int
    /// Fingerprint of the database and files when the run was prepared.
    let fingerprint: String
}

struct ICloudBackupRunResult: Equatable {
    enum Cleanup: String {
        case done
        /// Expired snapshots were removed, but unused files were kept because a
        /// remaining snapshot could not be read on this device.
        case partial
        case failed
    }

    let snapshotID: String
    let uploadedBlobs: Int
    let reusedBlobs: Int
    /// Files left out of the snapshot because they are too large for one
    /// CloudKit save (`ICloudBackupEngine.maxBlobParts`).
    let skippedFiles: Int
    let cleanup: Cleanup
}

/// Uploads one snapshot: changed files first, then the database, and commits
/// the snapshot record only after the server holds every blob it names.
/// Cleanup runs only after a successful commit; a failed run deletes nothing.
final class ICloudBackupEngine {
    /// Staged blobs are uploaded together up to these limits (A1 batches).
    static let batchBytes = 64 * 1024 * 1024
    static let batchRecords = 300
    /// CloudKit accepts at most 400 records in one save.
    static let maxRecordsPerSave = 400
    /// A blob and its parts are saved together, so a file of more parts
    /// (about 12.5 GiB at 32 MiB parts) can never upload. It is left out of
    /// every snapshot and reported, instead of failing each run the same way.
    static let maxBlobParts = maxRecordsPerSave - 1
    /// The largest encrypted size that fits `maxBlobParts` default-size parts.
    /// Reported to the settings screen so its copy states the real limit.
    static let maxFileBytes = maxBlobParts * ICloudBackupRecords.partSize
    /// Unreferenced blobs younger than this may belong to another device's
    /// upload that has not committed yet.
    static let orphanAge: TimeInterval = 24 * 3600

    let remote: ICloudBackupRemote
    let keys: BackupKeyRing
    let sets: [BackupFileSet]
    let staging: ICloudBackupStaging
    let ledgerURL: URL
    let deviceLabel: String
    let now: () -> Date

    init(
        remote: ICloudBackupRemote, keys: BackupKeyRing, sets: [BackupFileSet], staging: ICloudBackupStaging,
        ledgerURL: URL, deviceLabel: String, now: @escaping () -> Date = Date.init,
    ) {
        self.remote = remote
        self.keys = keys
        self.sets = sets
        self.staging = staging
        self.ledgerURL = ledgerURL
        self.deviceLabel = deviceLabel
        self.now = now
    }

    /// - Parameter adoptAccount: continue although this device last backed up
    ///   to a different Apple Account. Only an explicit user choice sets it.
    func run(_ database: ICloudBackupDatabaseSnapshot, adoptAccount: Bool = false) async throws -> ICloudBackupRunResult {
        defer { staging.clear() }
        var ledger = ICloudBackupLedger.load(from: ledgerURL)
        try ledger.admit(account: remote.accountID, adopt: adoptAccount)
        try? ledger.save(to: ledgerURL)
        let verifiers = try await remote.keyVerifiers()
        let key: BackupKeyMaterial
        do {
            key = try keys.keyForNewBackup(verifiers: verifiers)
        } catch {
            throw ICloudBackupFailure.keyUnavailable
        }
        let snapshotID = ICloudBackupNames.snapshotID()
        let (described, sources) = try describeFiles(&ledger, key: key)
        try? ledger.save(to: ledgerURL)

        let existing = try await remote.existingBlobs(Array(sources.keys))
        let missing = sources.filter { existing[$0.key] == nil }.sorted { $0.key < $1.key }
        let tooLarge = try await upload(missing, key: key)
        let files = described.filter { !tooLarge.contains($0.blobID) }
        let databaseBlob = try await uploadDatabase(database, snapshotID: snapshotID, key: key)

        let manifest = try ICloudBackupManifest(
            version: ICloudBackupManifest.currentVersion, snapshotID: snapshotID, createdAt: now(),
            schemaVersion: database.schemaVersion, deviceInstallID: ledger.deviceInstallID,
            database: .init(
                blobID: databaseBlob.blobID, plainSHA256: BackupKeyMaterial.hex(ICloudBackupLedger.sha256(of: database.url)),
                size: Self.size(of: database.url), snapshotKey: database.snapshotKey,
            ),
            files: files,
        )
        // Commit only what the server holds now, whatever this device's ledger says.
        let present = try await remote.existingBlobs(Array(manifest.blobIDs))
        guard Set(present.keys) == manifest.blobIDs else { throw ICloudBackupFailure.retryLater }
        let sealedManifest = try sealManifest(manifest, key: key)
        let snapshot = ICloudBackupSnapshot(
            snapshotID: snapshotID, createdAt: manifest.createdAt, schemaVersion: manifest.schemaVersion,
            keyID: key.keyID, deviceInstallID: ledger.deviceInstallID, deviceLabel: deviceLabel,
            totalCipherSize: present.values.reduce(0) { $0 + $1.cipherSize },
        )
        let keyCheck = verifiers.contains { $0.keyID == key.keyID } ? nil : try BackupKeyVerifier.make(for: key)
        try await remote.commit(snapshot, manifest: sealedManifest, keyCheck: keyCheck)

        ledger.committed(snapshotID, fingerprint: database.fingerprint, account: remote.accountID)
        try? ledger.save(to: ledgerURL)
        let cleanup = await ICloudBackupCleanup(remote: remote, keys: keys, staging: staging)
            .run(deviceInstallID: ledger.deviceInstallID, now: now(), orphanAge: Self.orphanAge)
        return ICloudBackupRunResult(
            snapshotID: snapshotID, uploadedBlobs: missing.count - tooLarge.count, reusedBlobs: sources.count - missing.count,
            skippedFiles: described.count - files.count, cleanup: cleanup,
        )
    }

    /// Lists every registered file, with one source file per distinct blob.
    private func describeFiles(_ ledger: inout ICloudBackupLedger, key: BackupKeyMaterial) throws -> ([ICloudBackupManifest.File], [String: BackupFileEntry]) {
        let entries = try sets.flatMap { try $0.files() }
        var files: [ICloudBackupManifest.File] = []
        var sources: [String: BackupFileEntry] = [:]
        for entry in entries {
            let digest = try ledger.digest(of: entry)
            let blobID = ICloudBackupNames.fileBlobID(plainSHA256: digest, backupKey: key.key)
            files.append(.init(setID: entry.setID, name: entry.name, blobID: blobID, plainSHA256: BackupKeyMaterial.hex(digest), size: entry.size))
            sources[blobID] = sources[blobID] ?? entry
        }
        ledger.keepDigests(for: entries)
        return (files, sources)
    }

    /// Stages a few files at a time and uploads each batch before staging more,
    /// so free space needs to hold only one batch. Returns the blobs left out
    /// because they need more than `maxBlobParts` parts.
    private func upload(_ missing: [(key: String, value: BackupFileEntry)], key: BackupKeyMaterial) async throws -> Set<String> {
        var tooLarge: Set<String> = []
        var batch: [ICloudBackupStagedBlob] = []
        var bytes = 0
        func flush() async throws {
            guard !batch.isEmpty else { return }
            let sending = batch
            batch = []
            bytes = 0
            defer { sending.forEach(staging.remove) }
            try await remote.upload(sending)
        }
        for (blobID, entry) in missing {
            // Encryption only adds bytes, so this many plaintext bytes already
            // need too many parts; the file is not even staged.
            if entry.size > Self.maxBlobParts * staging.partSize {
                tooLarge.insert(blobID)
                continue
            }
            if !staging.hasRoom(forPlainSize: entry.size) {
                try await flush()
                guard staging.hasRoom(forPlainSize: entry.size) else { throw ICloudBackupFailure.deviceStorage }
            }
            let staged = try staging.seal(entry.url, blobID: blobID, kind: .file, key: key)
            guard staged.parts.count <= Self.maxBlobParts else {
                staging.remove(staged)
                tooLarge.insert(blobID)
                continue
            }
            // A large file must not push the batch over one save's record limit.
            if batch.reduce(0, { $0 + $1.parts.count + 1 }) + staged.parts.count + 1 > Self.maxRecordsPerSave {
                try await flush()
            }
            batch.append(staged)
            bytes += staged.blob.cipherSize
            if bytes >= Self.batchBytes || batch.reduce(0, { $0 + $1.parts.count + 1 }) >= Self.batchRecords {
                try await flush()
            }
        }
        try await flush()
        return tooLarge
    }

    private func uploadDatabase(_ database: ICloudBackupDatabaseSnapshot, snapshotID: String, key: BackupKeyMaterial) async throws -> ICloudBackupBlob {
        guard staging.hasRoom(forPlainSize: Self.size(of: database.url)) else { throw ICloudBackupFailure.deviceStorage }
        let staged = try staging.seal(database.url, blobID: ICloudBackupNames.databaseBlobID(snapshotID: snapshotID), kind: .database, key: key)
        defer { staging.remove(staged) }
        try await remote.upload([staged])
        return staged.blob
    }

    private func sealManifest(_ manifest: ICloudBackupManifest, key: BackupKeyMaterial) throws -> URL {
        let plain = staging.directory.appendingPathComponent("manifest.json")
        try manifest.encoded().write(to: plain, options: [.withoutOverwriting])
        defer { try? FileManager.default.removeItem(at: plain) }
        let staged = try staging.seal(plain, blobID: ICloudBackupNames.manifestBlobID(snapshotID: manifest.snapshotID), kind: .manifest, key: key, splits: false)
        return staged.parts[0]
    }

    static func size(of url: URL) -> Int {
        ((try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? NSNumber)?.intValue ?? 0
    }
}
