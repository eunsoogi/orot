import Foundation
import React

/// React Native bridge for the app-owned iCloud backup.
///
/// The bridge exposes only content-free status. Backup keys, file names and
/// plaintext stay in native code; later backup and restore steps are added
/// here as they are implemented.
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
}
