import Foundation
import React

/// Restore methods of the iCloud backup bridge. Results carry dates, counts
/// and the device name the person gave their iPhone; file names, file
/// contents and backup keys stay in native code. The one secret that crosses
/// the bridge is the random key of the downloaded database snapshot, because
/// JavaScript opens the database that imports it.
extension ICloudBackupModule {
    /// Resolves the account's snapshots, newest first: `[{ snapshotID,
    /// createdAt, deviceLabel, schemaVersion, totalCipherSize, keyID,
    /// keyAvailable }]`, with `createdAt` in milliseconds. Rejects with a
    /// failure code such as `icloudSignedOut`.
    @objc(restoreOffers:resolver:rejecter:)
    func restoreOffers(
        _ options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        settle(resolve, reject) {
            try await ICloudBackupRestorer.shared.offers(policy: Self.policy(options)).map { offer in
                [
                    "snapshotID": offer.snapshotID,
                    "createdAt": offer.createdAt.timeIntervalSince1970 * 1000,
                    "deviceLabel": offer.deviceLabel,
                    "schemaVersion": offer.schemaVersion,
                    "totalCipherSize": offer.totalCipherSize,
                    "keyID": BackupKeyMaterial.hex(offer.keyID),
                    "keyAvailable": offer.keyAvailable,
                ] as [String: Any]
            }
        }
    }

    /// Resolves whether the backup key with this key ID reached the Keychain.
    /// Reads the Keychain only and never rejects.
    @objc(hasRestoreKey:resolver:rejecter:)
    func hasRestoreKey(
        _ keyID: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        DispatchQueue.global(qos: .userInitiated).async {
            resolve(ICloudBackupRestorer.hasKey(hexKeyID: keyID))
        }
    }

    /// Downloads and checks one snapshot. Resolves `{ token, directory,
    /// snapshotName, restoredName, key, schemaVersion }` for the database
    /// import. Rejects with a failure code such as `keyUnavailable`, with
    /// `newerSchema` before the payload is downloaded when the snapshot is
    /// newer than `options.maxSchemaVersion`, and with `damaged` when it
    /// cannot be read back intact.
    @objc(prepareRestore:options:resolver:rejecter:)
    func prepareRestore(
        _ snapshotID: String,
        options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        settle(resolve, reject) {
            // Without the app's schema version nothing is downloaded.
            guard let maxSchemaVersion = (options["maxSchemaVersion"] as? NSNumber)?.intValue, maxSchemaVersion >= 0 else {
                throw ICloudBackupFailure.failed
            }
            let prepared = try await ICloudBackupRestorer.shared.prepare(
                snapshotID: snapshotID, maxSchemaVersion: maxSchemaVersion, policy: Self.policy(options),
            )
            return [
                "token": prepared.token,
                "directory": prepared.directory.root.path,
                "snapshotName": ICloudBackupRestoreDirectory.snapshotName,
                "restoredName": ICloudBackupRestoreDirectory.restoredName,
                "key": prepared.manifest.database.snapshotKey,
                "schemaVersion": prepared.manifest.schemaVersion,
            ] as [String: Any]
        }
    }

    /// Places the imported database and the files. Resolves `{ placedFiles,
    /// unchangedFiles, movedAsideFiles, skippedFiles, preserved }`.
    @objc(installRestore:resolver:rejecter:)
    func installRestore(
        _ token: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        settle(resolve, reject) {
            let result = try await ICloudBackupRestorer.shared.install(token: token)
            return [
                "placedFiles": result.placedFiles,
                "unchangedFiles": result.unchangedFiles,
                "movedAsideFiles": result.movedAsideFiles,
                "skippedFiles": result.skippedFiles,
                "preserved": result.preserved,
            ] as [String: Any]
        }
    }

    /// Stops the download of a running `prepareRestore`, which then rejects.
    /// A restore that already finished downloading is left to `discardRestore`.
    @objc(cancelRestore:rejecter:)
    func cancelRestore(
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        settle(resolve, reject) {
            await ICloudBackupRestorer.shared.cancel()
            return NSNull()
        }
    }

    @objc(discardRestore:resolver:rejecter:)
    func discardRestore(
        _ token: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        settle(resolve, reject) {
            await ICloudBackupRestorer.shared.discard(token: token)
            return NSNull()
        }
    }
}
