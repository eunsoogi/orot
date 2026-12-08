import Foundation
import Security

/// iCloud Keychain storage for backup keys.
///
/// Items are synchronizable so a reinstall or a new device on the same Apple
/// Account can open earlier backups. Synchronizable items cannot use a
/// `ThisDeviceOnly` class, so the key uses `WhenUnlocked`: it is readable only
/// while the device is unlocked, which is why backup staging runs while
/// unlocked and only the upload of already encrypted files continues while
/// locked. Apple documents that updating or deleting a synchronizable item
/// changes every copy, so this type has no update or delete path at all.
/// Persistent references are not used because Apple notes they cannot move
/// between devices.
struct BackupKeychainStorage: BackupKeyStorage {
    /// Private so no other code can address these items; CI also rejects any
    /// other source that names the service or touches synchronizable items.
    private static let service = "com.orot.mobile.icloud-backup-key.v1"

    enum Failure: Error, Equatable {
        case keychainStatus(OSStatus)
        case duplicateWithDifferentValue
    }

    /// Reads only synchronizable items. A local-only item under this service
    /// is never written by the app, would not reach other devices and is not
    /// trusted as a backup key.
    func synchronizedKeys() throws -> [Data] {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrSynchronizable as String: kCFBooleanTrue as Any,
            kSecReturnData as String: true,
            kSecReturnAttributes as String: true,
            kSecMatchLimit as String: kSecMatchLimitAll,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return []
        }
        guard status == errSecSuccess else { throw Failure.keychainStatus(status) }
        let items = result as? [[String: Any]] ?? []
        return items.compactMap { $0[kSecValueData as String] as? Data }
    }

    func addSynchronizedKey(_ raw: Data, account: String) throws {
        let item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: kCFBooleanTrue as Any,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlocked,
            kSecValueData as String: raw,
        ]
        let status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecDuplicateItem {
            // The account is derived from the key bytes, so an existing item
            // with the same account must hold the same key. Anything else is
            // reported instead of overwritten.
            guard try synchronizedKeys().contains(raw) else { throw Failure.duplicateWithDifferentValue }
            return
        }
        guard status == errSecSuccess else { throw Failure.keychainStatus(status) }
    }
}
