import CryptoKit
import Foundation

/// One iCloud backup key and its public identifier.
///
/// The key is never derived from the SQLCipher database key and never leaves the
/// device except through iCloud Keychain synchronization or a recovery code the
/// user chooses to save.
struct BackupKeyMaterial {
    static let byteCount = 32

    let keyID: Data
    let key: SymmetricKey

    init?(raw: Data) {
        guard raw.count == Self.byteCount else { return nil }
        keyID = Self.keyID(for: raw)
        key = SymmetricKey(data: raw)
    }

    /// A one-way identifier lets records name their key without revealing it.
    static func keyID(for raw: Data) -> Data {
        Data(SHA256.hash(data: Data("orot-backup-key-id-v1".utf8) + raw).prefix(BackupEnvelopeHeader.keyIDLength))
    }

    var keyIDHex: String {
        Self.hex(keyID)
    }

    static func hex(_ bytes: Data) -> String {
        bytes.map { String(format: "%02x", $0) }.joined()
    }
}

/// Proof stored beside the backups that a key can open them.
///
/// Restore and recovery-code entry compare a candidate key against these
/// verifiers before any backup data is downloaded, so a wrong code is rejected
/// early and a key that is merely present is not assumed to match.
struct BackupKeyVerifier: Equatable {
    let keyID: Data
    let sealed: Data

    static func make(for material: BackupKeyMaterial) throws -> BackupKeyVerifier {
        let box = try AES.GCM.seal(Self.plaintext, using: material.key, authenticating: material.keyID)
        guard let combined = box.combined else { throw BackupKeyRingError.invalidKeyMaterial }
        return BackupKeyVerifier(keyID: material.keyID, sealed: combined)
    }

    func matches(_ material: BackupKeyMaterial) -> Bool {
        guard material.keyID == keyID,
              let box = try? AES.GCM.SealedBox(combined: sealed),
              let opened = try? AES.GCM.open(box, using: material.key, authenticating: keyID)
        else { return false }
        return opened == Self.plaintext
    }

    private static let plaintext = Data("orot-backup-key-check-v1".utf8)
}

enum BackupKeyRingError: Error, Equatable {
    case invalidKeyMaterial
    /// Backups exist for this account, but no key on this device opens them.
    /// A new key would make those backups look abandoned, so the caller must
    /// wait for iCloud Keychain, accept a recovery code, or get explicit consent.
    case existingBackupKeyUnavailable
    case storageVerificationFailed
}

/// Storage for synchronized backup keys. Implementations may add items but must
/// never update or delete them: a change to a synchronized item would affect
/// every device on the account at once.
protocol BackupKeyStorage {
    func synchronizedKeys() throws -> [Data]
    func addSynchronizedKey(_ raw: Data, account: String) throws
}

/// Chooses which backup key a new backup uses and which key opens a backup.
///
/// Keys coexist by identifier. A device whose Keychain has not finished
/// synchronizing may already hold a different key; keeping every key lets older
/// backups open once the missing key arrives.
struct BackupKeyRing {
    let storage: BackupKeyStorage
    let randomKey: () -> Data

    init(storage: BackupKeyStorage, randomKey: @escaping () -> Data = { BackupEnvelope.randomBytes(BackupKeyMaterial.byteCount) }) {
        self.storage = storage
        self.randomKey = randomKey
    }

    /// Malformed items are ignored rather than repaired, because repairing
    /// would require updating a synchronized item.
    func availableKeys() throws -> [BackupKeyMaterial] {
        var seen = Set<Data>()
        return try storage.synchronizedKeys().compactMap(BackupKeyMaterial.init(raw:)).filter {
            seen.insert($0.keyID).inserted
        }
    }

    func key(for keyID: Data) throws -> BackupKeyMaterial? {
        try availableKeys().first { $0.keyID == keyID }
    }

    /// Picks the key for the next backup.
    ///
    /// - `verifiers` are the account's existing key checks, newest first.
    /// - A local key matching the newest verifier wins, so all devices keep
    ///   writing with the key the account already uses.
    /// - A new key is created only when the account has no backups, or when the
    ///   user explicitly agreed to start a new key while older backups stay
    ///   unreadable on this device.
    func keyForNewBackup(verifiers: [BackupKeyVerifier], allowNewKeyWithUnreadableBackups: Bool = false) throws -> BackupKeyMaterial {
        let local = try availableKeys()
        for verifier in verifiers {
            if let match = local.first(where: verifier.matches) {
                return match
            }
        }
        if !verifiers.isEmpty, !allowNewKeyWithUnreadableBackups {
            throw BackupKeyRingError.existingBackupKeyUnavailable
        }
        if verifiers.isEmpty, let existing = local.first {
            return existing
        }
        return try createKey()
    }

    /// Adds a key from a recovery code only when it opens one of the account's
    /// backups. Nothing is stored when the code is wrong.
    func addRecoveredKey(_ raw: Data, verifiers: [BackupKeyVerifier]) throws -> BackupKeyMaterial {
        guard let material = BackupKeyMaterial(raw: raw), verifiers.contains(where: { $0.matches(material) }) else {
            throw BackupKeyRingError.invalidKeyMaterial
        }
        if try key(for: material.keyID) != nil {
            return material
        }
        try storage.addSynchronizedKey(raw, account: material.keyIDHex)
        guard try key(for: material.keyID) != nil else { throw BackupKeyRingError.storageVerificationFailed }
        return material
    }

    private func createKey() throws -> BackupKeyMaterial {
        let raw = randomKey()
        guard let material = BackupKeyMaterial(raw: raw) else { throw BackupKeyRingError.invalidKeyMaterial }
        try storage.addSynchronizedKey(raw, account: material.keyIDHex)
        // Read back before any file is encrypted, so no backup depends on a key
        // that Keychain did not actually keep.
        guard try key(for: material.keyID) != nil else { throw BackupKeyRingError.storageVerificationFailed }
        return material
    }
}
