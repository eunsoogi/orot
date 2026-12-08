@testable import NativeSwiftRegressions
import XCTest

/// Shipping backup key policy with an in-memory key store: keys are only ever
/// added, an account's existing key is preferred, and a device that cannot open
/// existing backups does not silently start a new key.
final class BackupKeyRingTests: XCTestCase {
    private final class MemoryStorage: BackupKeyStorage {
        var items: [Data] = []
        var added: [(Data, String)] = []
        var dropsWrites = false

        func synchronizedKeys() throws -> [Data] {
            items
        }

        func addSynchronizedKey(_ raw: Data, account: String) throws {
            added.append((raw, account))
            if !dropsWrites {
                items.append(raw)
            }
        }
    }

    private func raw(_ byte: UInt8) -> Data {
        Data(repeating: byte, count: 32)
    }

    private func material(_ byte: UInt8) -> BackupKeyMaterial {
        BackupKeyMaterial(raw: raw(byte))!
    }

    func testKeyIdentifierIsStableOneWayAndSixteenBytes() {
        XCTAssertEqual(material(1).keyID, material(1).keyID)
        XCTAssertNotEqual(material(1).keyID, material(2).keyID)
        XCTAssertEqual(material(1).keyID.count, 16)
        XCTAssertNil(material(1).keyIDHex.range(of: String(repeating: "01", count: 16)))
        XCTAssertNil(BackupKeyMaterial(raw: Data(count: 31)))
    }

    func testFirstBackupCreatesOneVerifiedKeyAndLaterBackupsReuseIt() throws {
        let storage = MemoryStorage()
        let ring = BackupKeyRing(storage: storage) { self.raw(5) }
        let first = try ring.keyForNewBackup(verifiers: [])
        XCTAssertEqual(first.keyID, material(5).keyID)
        XCTAssertEqual(storage.added.map(\.1), [material(5).keyIDHex])
        XCTAssertEqual(try ring.keyForNewBackup(verifiers: []).keyID, first.keyID)
        XCTAssertEqual(storage.added.count, 1)
    }

    func testAccountKeyWinsNewestFirstOverOtherLocalKeys() throws {
        let storage = MemoryStorage()
        storage.items = [raw(1), raw(2), raw(3)]
        let ring = BackupKeyRing(storage: storage) { XCTFail("must not create"); return Data() }
        let newer = try BackupKeyVerifier.make(for: material(2))
        let older = try BackupKeyVerifier.make(for: material(3))
        XCTAssertEqual(try ring.keyForNewBackup(verifiers: [newer, older]).keyID, material(2).keyID)
        storage.items = [raw(1), raw(3)]
        XCTAssertEqual(try ring.keyForNewBackup(verifiers: [newer, older]).keyID, material(3).keyID)
        XCTAssertTrue(storage.added.isEmpty)
    }

    func testUnreadableExistingBackupsNeedExplicitConsentForANewKey() throws {
        let storage = MemoryStorage()
        storage.items = [raw(1)]
        let ring = BackupKeyRing(storage: storage) { self.raw(9) }
        let accountKey = try BackupKeyVerifier.make(for: material(2))
        XCTAssertThrowsError(try ring.keyForNewBackup(verifiers: [accountKey])) {
            XCTAssertEqual($0 as? BackupKeyRingError, .existingBackupKeyUnavailable)
        }
        XCTAssertTrue(storage.added.isEmpty)
        let created = try ring.keyForNewBackup(verifiers: [accountKey], allowNewKeyWithUnreadableBackups: true)
        XCTAssertEqual(created.keyID, material(9).keyID)
        XCTAssertEqual(storage.items, [raw(1), raw(9)], "the earlier key stays")
    }

    func testKeyThatKeychainDidNotKeepIsNeverUsed() {
        let storage = MemoryStorage()
        storage.dropsWrites = true
        let ring = BackupKeyRing(storage: storage) { self.raw(4) }
        XCTAssertThrowsError(try ring.keyForNewBackup(verifiers: [])) {
            XCTAssertEqual($0 as? BackupKeyRingError, .storageVerificationFailed)
        }
    }

    func testMalformedAndDuplicateItemsAreIgnoredNotRepaired() throws {
        let storage = MemoryStorage()
        storage.items = [Data(count: 3), raw(6), raw(6)]
        let ring = BackupKeyRing(storage: storage)
        XCTAssertEqual(try ring.availableKeys().map(\.keyID), [material(6).keyID])
        XCTAssertNil(try ring.key(for: material(7).keyID))
        XCTAssertTrue(storage.added.isEmpty)
    }

    func testRecoveryCodeIsAddedOnlyWhenItOpensTheAccountsBackups() throws {
        let storage = MemoryStorage()
        let ring = BackupKeyRing(storage: storage)
        let verifiers = try [BackupKeyVerifier.make(for: material(8))]
        XCTAssertThrowsError(try ring.addRecoveredKey(raw(1), verifiers: verifiers)) {
            XCTAssertEqual($0 as? BackupKeyRingError, .invalidKeyMaterial)
        }
        XCTAssertThrowsError(try ring.addRecoveredKey(Data(count: 5), verifiers: verifiers))
        XCTAssertTrue(storage.added.isEmpty)
        XCTAssertEqual(try ring.addRecoveredKey(raw(8), verifiers: verifiers).keyID, material(8).keyID)
        XCTAssertEqual(try ring.addRecoveredKey(raw(8), verifiers: verifiers).keyID, material(8).keyID)
        XCTAssertEqual(storage.added.count, 1)
    }

    func testVerifierMatchesOnlyItsOwnKey() throws {
        let verifier = try BackupKeyVerifier.make(for: material(1))
        XCTAssertTrue(verifier.matches(material(1)))
        XCTAssertFalse(verifier.matches(material(2)))
        let forged = BackupKeyVerifier(keyID: material(2).keyID, sealed: verifier.sealed)
        XCTAssertFalse(forged.matches(material(2)))
        XCTAssertFalse(BackupKeyVerifier(keyID: verifier.keyID, sealed: Data(count: 4)).matches(material(1)))
    }
}
