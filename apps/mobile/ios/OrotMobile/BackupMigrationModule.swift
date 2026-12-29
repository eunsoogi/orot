import Foundation
import React
import Security

@objc(BackupMigrationModule)
public final class BackupMigrationModule: NSObject {
    private static let keychainService = "com.orot.mobile.database-encryption-key.v1"
    private static let keychainAccount = "database"
    private static let databaseName = "orot-secure.db"
    private static let oldAccessibility = kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String
    private static let backupAccessibility = kSecAttrAccessibleWhenUnlocked as String
    /// One caller at a time moves the database aside or reads its state, so a move that is
    /// found unfinished was interrupted by the end of an earlier process or by a failed undo.
    private static let databaseFiles = NSLock()

    @objc public static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc(migrateDatabaseKeyForBackup:rejecter:)
    public func migrateDatabaseKeyForBackup(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try Self.migrateDatabaseKey()
        }
    }

    @objc(isDatabaseKeyBackupEligible:rejecter:)
    public func isDatabaseKeyBackupEligible(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            guard let item = try Self.readDatabaseKey() else { return false }
            return Self.isValidKey(item.data) && item.accessibility == Self.backupAccessibility
        }
    }

    #if OROT_BACKUP_PROBE_TEST || OROT_TESTS
        static func backupKeyAccessibilityForProbe() throws -> String {
            guard let item = try readDatabaseKey() else { return "missing" }
            if item.accessibility == oldAccessibility {
                return "this-device-only"
            }
            if item.accessibility == backupAccessibility {
                return "when-unlocked"
            }
            return "other"
        }
    #endif

    @objc(databaseFileState:location:resolver:rejecter:)
    public func databaseFileState(
        _ name: String,
        location: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            let database = try Self.databaseURL(name, location)
            Self.databaseFiles.lock()
            defer { Self.databaseFiles.unlock() }
            try ICloudBackupRestorePlacement.undoInterruptedMoves(
                database: database, preservedRoot: ICloudBackupRestorer.Paths().preserved,
            )
            let databaseExists = FileManager.default.fileExists(atPath: database.path)
            // Orphaned WAL/journal files can retain committed data and must not become a first-run database.
            let hasSidecars = !databaseExists && ["-wal", "-shm", "-journal"].contains {
                FileManager.default.fileExists(atPath: database.path + $0)
            }
            return databaseExists ? "present" : hasSidecars ? "partial" : "missing"
        }
    }

    /// Moves a database that has no key aside. Resolves to false when the key is there; a
    /// Keychain that cannot be read rejects, because that is not a missing key.
    @objc(setDatabaseAsideWithoutKey:location:resolver:rejecter:)
    public func setDatabaseAsideWithoutKey(
        _ name: String,
        location: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            let database = try Self.databaseURL(name, location)
            Self.databaseFiles.lock()
            defer { Self.databaseFiles.unlock() }
            let slot = try ICloudBackupRestorePlacement.freeSlot(ICloudBackupRestorer.Paths().preserved
                .appendingPathComponent(ICloudBackupRestorer.slotName(Date()), isDirectory: true))
            return try ICloudBackupRestorePlacement(sets: [], database: database, preserved: slot)
                .setDatabaseAside { try Self.readDatabaseKey() == nil }
        }
    }

    @objc(prepareRecordingsForBackup:rejecter:)
    public func prepareRecordingsForBackup(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve: resolve, reject: reject) {
            try RecordingFileSecurity.prepareForDeviceBackup()
        }
    }

    private static func databaseURL(_ name: String, _ location: String) throws -> URL {
        guard name == databaseName, location.hasPrefix("/") else {
            throw BackupMigrationFailure.invalidDatabaseLocation
        }
        return URL(fileURLWithPath: location, isDirectory: true).standardizedFileURL.appendingPathComponent(name)
    }

    private func perform(
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock,
        operation: @escaping () throws -> Any,
    ) {
        DispatchQueue.global(qos: .utility).async {
            do {
                try resolve(operation())
            } catch {
                reject("BACKUP_PREPARATION_FAILED", error.localizedDescription, error as NSError)
            }
        }
    }

    private static func migrateDatabaseKey() throws -> String {
        guard let previous = try readDatabaseKey() else { return "missing" }
        guard isValidKey(previous.data) else { throw BackupMigrationFailure.invalidKeychainItem }
        if previous.accessibility == backupAccessibility {
            return "alreadyEligible"
        }
        guard previous.accessibility == oldAccessibility else {
            throw BackupMigrationFailure.unsupportedAccessibility
        }

        // Update only the Keychain class so the existing database keeps its exact SQLCipher key bytes.
        let status = SecItemUpdate(
            keychainQuery() as CFDictionary,
            [
                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlocked,
                kSecValueData as String: previous.data,
            ] as CFDictionary,
        )
        #if OROT_BACKUP_PROBE_TEST || OROT_TESTS
            // Hide only the first post-update readback so the real rollback path runs.
            let updated = try BackupMigrationProbeSupport.readAfterSuccessfulUpdate(status: status) {
                try readDatabaseKey()
            }
        #else
            let updated = try readDatabaseKey()
        #endif
        guard let updated,
              updated.data == previous.data,
              updated.accessibility == backupAccessibility
        else {
            if let current = try readDatabaseKey(),
               current.data == previous.data,
               current.accessibility == oldAccessibility
            {
                throw BackupMigrationFailure.keychainWrite(status == errSecSuccess ? errSecDecode : status)
            }
            try restorePreviousKey(previous)
            throw BackupMigrationFailure.keychainWrite(status == errSecSuccess ? errSecDecode : status)
        }
        return "migrated"
    }

    private static func restorePreviousKey(_ item: DatabaseKeychainItem) throws {
        // If new eligibility cannot be read back, retain the prior key and device-only protection.
        var attributes = keychainQuery()
        attributes[kSecAttrAccessible as String] = item.accessibility as CFString
        attributes[kSecValueData as String] = item.data
        let addStatus = SecItemAdd(attributes as CFDictionary, nil)
        if addStatus != errSecSuccess, addStatus != errSecDuplicateItem {
            throw BackupMigrationFailure.keychainWrite(addStatus)
        }
        if addStatus == errSecDuplicateItem {
            let updateStatus = SecItemUpdate(
                keychainQuery() as CFDictionary,
                [
                    kSecAttrAccessible as String: item.accessibility as CFString,
                    kSecValueData as String: item.data,
                ] as CFDictionary,
            )
            guard updateStatus == errSecSuccess else {
                throw BackupMigrationFailure.keychainWrite(updateStatus)
            }
        }
        guard let restored = try readDatabaseKey(),
              restored.data == item.data,
              restored.accessibility == item.accessibility
        else {
            throw BackupMigrationFailure.invalidKeychainItem
        }
    }

    private static func readDatabaseKey() throws -> DatabaseKeychainItem? {
        var query = keychainQuery()
        query[kSecReturnData as String] = true
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else { throw BackupMigrationFailure.keychainRead(status) }
        guard let attributes = result as? [String: Any],
              let data = attributes[kSecValueData as String] as? Data,
              let accessibility = attributes[kSecAttrAccessible as String] as? String
        else {
            throw BackupMigrationFailure.invalidKeychainItem
        }
        return DatabaseKeychainItem(data: data, accessibility: accessibility)
    }

    private static func keychainQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
            kSecAttrSynchronizable as String: false,
        ]
    }

    private static func isValidKey(_ data: Data) -> Bool {
        guard let value = String(data: data, encoding: .utf8) else { return false }
        return value.range(of: "^[0-9a-fA-F]{64}$", options: .regularExpression) != nil
    }
}
