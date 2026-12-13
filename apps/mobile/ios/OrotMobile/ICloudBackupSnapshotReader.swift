import Foundation

/// Reads a committed snapshot back from the server.
///
/// Every blob is decrypted into a new file and checked against the plaintext
/// digest in the manifest, so a restore never places a file whose contents
/// differ from what was backed up. Cleanup uses it to read manifests, and the
/// restore flow places the extracted files.
struct ICloudBackupSnapshotReader {
    let remote: ICloudBackupRemote
    let keys: BackupKeyRing
    let staging: ICloudBackupStaging

    func manifest(of snapshot: ICloudBackupSnapshot) async throws -> ICloudBackupManifest {
        try staging.ensure()
        let blobID = ICloudBackupNames.manifestBlobID(snapshotID: snapshot.snapshotID)
        let sealed = staging.directory.appendingPathComponent("\(blobID).download")
        let plain = staging.directory.appendingPathComponent("\(blobID).json")
        defer {
            try? FileManager.default.removeItem(at: sealed)
            try? FileManager.default.removeItem(at: plain)
        }
        // Account and snapshot lookup may have completed after cancellation.
        try Task.checkCancellation()
        try await remote.downloadManifest(snapshot.snapshotID, to: sealed)
        _ = try decrypt(sealed, to: plain, blobID: blobID)
        let manifest = try ICloudBackupManifest.decode(Data(contentsOf: plain))
        guard manifest.snapshotID == snapshot.snapshotID else { throw ICloudBackupManifestError.invalidContent }
        return manifest
    }

    /// Writes the database snapshot (still encrypted with its snapshot key) to
    /// `destination`.
    func extractDatabase(_ manifest: ICloudBackupManifest, to destination: URL) async throws {
        let blobs = try await existing([manifest.database.blobID])
        try await extract(blobs[manifest.database.blobID], to: destination, plainSHA256: manifest.database.plainSHA256)
    }

    /// Writes every file of the manifest to `root/<setID>/<name>`. Files of
    /// sets this app version does not register are written too, so a newer
    /// backup is never cut short; the caller decides where they go.
    func extractFiles(_ manifest: ICloudBackupManifest, into root: URL) async throws {
        let blobs = try await existing(manifest.files.map(\.blobID))
        for file in manifest.files {
            let folder = root.appendingPathComponent(file.setID, isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try await extract(blobs[file.blobID], to: folder.appendingPathComponent(file.name), plainSHA256: file.plainSHA256)
        }
    }

    /// Fails when any named blob is missing, before anything is written.
    private func existing(_ blobIDs: [String]) async throws -> [String: ICloudBackupBlob] {
        let unique = Array(Set(blobIDs))
        let found = try await remote.existingBlobs(unique)
        guard found.count == unique.count else { throw ICloudBackupFailure.failed }
        return found
    }

    /// Stops before each download once the restore was cancelled.
    private func extract(_ blob: ICloudBackupBlob?, to destination: URL, plainSHA256: String) async throws {
        try Task.checkCancellation()
        guard let blob else { throw ICloudBackupFailure.failed }
        try staging.ensure()
        let sealed = staging.directory.appendingPathComponent("\(blob.blobID).download")
        defer { try? FileManager.default.removeItem(at: sealed) }
        try await remote.downloadBlob(blob, to: sealed)
        let digest = try decrypt(sealed, to: destination, blobID: blob.blobID)
        guard BackupKeyMaterial.hex(digest) == plainSHA256 else {
            try? FileManager.default.removeItem(at: destination)
            throw BackupEnvelopeError.authenticationFailed
        }
    }

    private func decrypt(_ sealed: URL, to destination: URL, blobID: String) throws -> Data {
        try BackupEnvelope.decrypt(source: sealed, destination: destination, expectedBlobID: blobID) {
            try keys.key(for: $0)?.key
        }
    }
}
