import CloudKit
import Foundation

/// Decides whether this build may use the app-owned iCloud backup.
///
/// The iCloud backup entitlement is opt-in at build time: the default device
/// entitlements stay HealthKit-only so builds signed by a team without the
/// iCloud capability keep signing and installing. `Info.plist` records which
/// entitlements file the build used (`$(OROT_DEVICE_ENTITLEMENTS)`), so the app
/// and the signature are switched by the same build setting and cannot
/// disagree. Only a build signed with the iCloud backup entitlements creates a
/// CloudKit container.
enum ICloudBackupAvailability {
    static let entitlementsInfoKey = "OrotDeviceEntitlementsFile"
    static let entitlementsFileName = "OrotMobile.iCloudBackup.entitlements"

    static func isEnabledInBuild(infoDictionary: [String: Any]?) -> Bool {
        #if targetEnvironment(simulator)
            // Simulator builds always sign with the simulator entitlements,
            // even if the device entitlements setting is overridden.
            return false
        #else
            return entitlementsFile(infoDictionary) == entitlementsFileName
        #endif
    }

    /// Separated from the simulator guard so host tests can check the parsing.
    static func entitlementsFile(_ infoDictionary: [String: Any]?) -> String? {
        guard let path = infoDictionary?[entitlementsInfoKey] as? String else { return nil }
        return (path as NSString).lastPathComponent
    }

    /// Returns a store only for builds signed with the iCloud backup entitlement.
    static func makeStore(bundle: Bundle = .main) -> ICloudBackupStore? {
        guard isEnabledInBuild(infoDictionary: bundle.infoDictionary) else { return nil }
        return ICloudBackupStore(container: CKContainer(identifier: ICloudBackupRecords.containerIdentifier))
    }

    /// The single availability answer shown to JavaScript: `available` or a
    /// failure code from `ICloudBackupFailure`.
    static func current(bundle: Bundle = .main) async -> String {
        guard let store = makeStore(bundle: bundle) else { return ICloudBackupFailure.unavailableInBuild.rawValue }
        return await store.accountFailure()?.rawValue ?? "available"
    }
}
