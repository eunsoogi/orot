import Foundation
import React

/// Bridge methods for automatic backups and the backup status. None of them
/// rejects: each resolves a content-free value so the app can always decide.
public extension ICloudBackupModule {
    @objc(readStatus:rejecter:)
    func readStatus(resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock) {
        resolve(ICloudBackupStatusFile.read() ?? NSNull())
    }

    /// Resolves whether the status was written.
    @objc(writeStatus:resolver:rejecter:)
    func writeStatus(
        _ text: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        resolve((try? ICloudBackupStatusFile.write(text)) != nil)
    }

    /// Resolves `{ network, constrained, lowPower, unlocked }`.
    @objc(conditions:rejecter:)
    func conditions(resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock) {
        Task {
            await resolve(ICloudBackupScheduling.conditions())
        }
    }

    /// Resolves whether the files differ from the last committed snapshot.
    @objc(pendingChanges:rejecter:)
    func pendingChanges(resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.global(qos: .utility).async {
            resolve(ICloudBackupRunner.hasPendingChanges())
        }
    }

    @objc(scheduleBackgroundTask:rejecter:)
    func scheduleBackgroundTask(
        resolve: @escaping RCTPromiseResolveBlock,
        reject _: @escaping RCTPromiseRejectBlock,
    ) {
        DispatchQueue.main.async {
            resolve(ICloudBackupScheduling.schedule())
        }
    }

    /// Resolves whether a launched daily task waits for a backup.
    @objc(hasBackgroundTask:rejecter:)
    func hasBackgroundTask(resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            resolve(ICloudBackupScheduling.hasTask)
        }
    }

    @objc(finishBackgroundTask:resolver:rejecter:)
    func finishBackgroundTask(
        _ success: Bool,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        DispatchQueue.main.async {
            ICloudBackupScheduling.finishTask(success: success)
            resolve(NSNull())
        }
    }

    @objc(beginBackgroundWindow:rejecter:)
    func beginBackgroundWindow(
        resolve: @escaping RCTPromiseResolveBlock,
        reject _: @escaping RCTPromiseRejectBlock,
    ) {
        DispatchQueue.main.async {
            resolve(ICloudBackupScheduling.beginWindow())
        }
    }

    @objc(endBackgroundWindow:rejecter:)
    func endBackgroundWindow(
        resolve: @escaping RCTPromiseResolveBlock,
        reject _: @escaping RCTPromiseRejectBlock,
    ) {
        DispatchQueue.main.async {
            ICloudBackupScheduling.endWindow()
            resolve(NSNull())
        }
    }

    /// Resolves `posted`, `notAuthorized` or `failed`. The copy comes from
    /// JavaScript and names no record.
    @objc(postNotice:body:resolver:rejecter:)
    func postNotice(
        _ title: String,
        body: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        Task {
            await resolve(ICloudBackupScheduling.postNotice(title: title, body: body))
        }
    }
}
