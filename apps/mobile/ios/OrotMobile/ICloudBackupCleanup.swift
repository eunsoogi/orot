import Foundation

/// Removes expired snapshots and blobs that no remaining snapshot uses.
///
/// It runs only after a new snapshot committed. Snapshot records go first, so
/// an interruption leaves at most unused blobs for a later run. Unused blobs are
/// found by reading every remaining snapshot's manifest; when one cannot be
/// read on this device (for example another device's snapshot written with a
/// key this device does not have yet), only the expired snapshots and their own
/// database blobs are removed.
struct ICloudBackupCleanup {
    let remote: ICloudBackupRemote
    let keys: BackupKeyRing
    let staging: ICloudBackupStaging

    func run(deviceInstallID: String, now: Date, orphanAge: TimeInterval) async -> ICloudBackupRunResult.Cleanup {
        do {
            let snapshots = try await remote.snapshots()
            let expired = ICloudBackupRetention.expired(snapshots, deviceInstallID: deviceInstallID, now: now)
            let blobs = try await remote.blobs()
            let expiredDatabases = Set(expired.map { ICloudBackupNames.databaseBlobID(snapshotID: $0) })
            if !expired.isEmpty {
                try await remote.delete(
                    snapshotIDs: expired.sorted(),
                    blobs: blobs.map(\.blob).filter { expiredDatabases.contains($0.blobID) },
                )
            }
            guard let referenced = await referencedBlobs(snapshots.filter { !expired.contains($0.snapshotID) }) else {
                return .partial
            }
            let unused = ICloudBackupRetention.unreferenced(
                blobs.filter { !expiredDatabases.contains($0.blob.blobID) },
                referenced: referenced,
                cutoff: now.addingTimeInterval(-orphanAge),
            )
            if !unused.isEmpty {
                try await remote.delete(snapshotIDs: [], blobs: unused)
            }
            return .done
        } catch {
            return .failed
        }
    }

    /// Blob IDs named by the given snapshots, or nil when any manifest cannot
    /// be read here.
    private func referencedBlobs(_ snapshots: [ICloudBackupSnapshot]) async -> Set<String>? {
        var referenced = Set<String>()
        for snapshot in snapshots {
            guard let manifest = try? await ICloudBackupSnapshotReader(remote: remote, keys: keys, staging: staging).manifest(of: snapshot)
            else { return nil }
            referenced.formUnion(manifest.blobIDs)
        }
        return referenced
    }
}
