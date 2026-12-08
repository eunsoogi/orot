import Foundation
import React
import UIKit

/// React Native bridge for the app-owned iCloud backup.
///
/// The bridge exposes only content-free results. Backup keys, file names and
/// file contents stay in native code. The one secret that crosses the bridge is
/// the random key of a database snapshot, because JavaScript owns the open
/// database connection that exports it; that key never protects the device
/// database and reaches iCloud only inside the encrypted manifest.
@objc(ICloudBackupModule)
public final class ICloudBackupModule: NSObject {
    @objc public static func requiresMainQueueSetup() -> Bool {
        false
    }

    /// Resolves `available`, or a failure code such as `unavailableInBuild`
    /// or `icloudSignedOut`. It never rejects, so the settings screen can always show
    /// a state.
    @objc(availability:rejecter:)
    public func availability(
        resolve: @escaping RCTPromiseResolveBlock,
        reject _: @escaping RCTPromiseRejectBlock,
    ) {
        Task {
            await resolve(ICloudBackupAvailability.current())
        }
    }

    /// Resolves `{ status: "unchanged" }`, or `{ status: "ready", token,
    /// directory, name, key }` for the database export. Rejects with a failure
    /// code.
    @objc(prepareBackup:resolver:rejecter:)
    public func prepareBackup(
        _ options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        settle(resolve, reject) {
            guard let prepared = try await ICloudBackupRunner.shared.prepare(
                policy: Self.policy(options), adoptAccount: Self.adoptAccount(options),
            ) else {
                return ["status": "unchanged"]
            }
            return [
                "status": "ready",
                "token": prepared.token,
                "directory": prepared.snapshot.deletingLastPathComponent().path,
                "name": prepared.snapshot.lastPathComponent,
                "key": prepared.snapshotKey,
            ]
        }
    }

    /// Uploads the exported snapshot and resolves `{ status: "committed",
    /// uploadedFiles, reusedFiles, cleanup }`. Rejects with a failure code.
    @objc(runBackup:schemaVersion:options:resolver:rejecter:)
    public func runBackup(
        _ token: String,
        schemaVersion: NSNumber,
        options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        settle(resolve, reject) {
            let label = await MainActor.run { UIDevice.current.name }
            let result = try await ICloudBackupRunner.shared.run(
                token: token,
                schemaVersion: schemaVersion.intValue,
                policy: Self.policy(options),
                deviceLabel: label,
                adoptAccount: Self.adoptAccount(options),
            )
            return [
                "status": "committed",
                "uploadedFiles": result.uploadedBlobs,
                "reusedFiles": result.reusedBlobs,
                "skippedFiles": result.skippedFiles,
                "cleanup": result.cleanup.rawValue,
            ]
        }
    }

    /// Resolves `available`, `accountChanged` or a failure code without
    /// starting a backup. Never rejects.
    @objc(accountState:resolver:rejecter:)
    public func accountState(
        _ options: NSDictionary,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        Task {
            await resolve(ICloudBackupRunner.shared.accountState(policy: Self.policy(options)))
        }
    }

    @objc(discardBackup:resolver:rejecter:)
    public func discardBackup(
        _ token: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        settle(resolve, reject) {
            try await ICloudBackupRunner.shared.discard(token: token)
            return NSNull()
        }
    }

    /// Set only from an explicit user choice to back up to the current account.
    private static func adoptAccount(_ options: NSDictionary) -> Bool {
        options["adoptAccount"] as? Bool ?? false
    }

    private static func policy(_ options: NSDictionary) -> ICloudBackupTransferPolicy {
        ICloudBackupTransferPolicy(
            allowsCellularAccess: options["allowsCellularAccess"] as? Bool ?? false,
            userInitiated: options["userInitiated"] as? Bool ?? false,
        )
    }

    /// Rejects with the content-free failure code only.
    private func settle(
        _ resolve: @escaping RCTPromiseResolveBlock,
        _ reject: @escaping RCTPromiseRejectBlock,
        _ work: @escaping () async throws -> Any,
    ) {
        Task {
            do {
                try await resolve(work())
            } catch {
                let failure = ICloudBackupStoreError(error).failure.rawValue
                reject(failure, failure, nil)
            }
        }
    }
}
