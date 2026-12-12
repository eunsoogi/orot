import CloudKit
import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Only a backup write creates the backup zone. A first-run lookup, an
/// account check and a restore only read, so a zone the user removed in iCloud
/// settings is reported as "no backup" and stays removed. Uses an account
/// double and the in-memory server; real CloudKit behavior is not exercised.
final class ICloudBackupZoneTests: XCTestCase {
    private final class Account: ICloudBackupAccountService {
        var status: CKAccountStatus = .available
        var createdZones = 0

        func accountStatus() async throws -> CKAccountStatus {
            status
        }

        func userRecordName() async throws -> String {
            "_user"
        }

        func createZone(policy _: ICloudBackupTransferPolicy) async throws {
            createdZones += 1
        }
    }

    private let policy = ICloudBackupTransferPolicy(allowsCellularAccess: true, userInitiated: true)

    func testALookupOnAMissingZoneFindsNoBackupAndCreatesNothing() async throws {
        let account = Account()
        let clearance = try await account.clearAccount(policy: policy, zone: .read)
        let remote = ICloudBackupTestRemote()
        remote.zoneMissing = true
        let offers = try await ICloudBackupRestoreSource.offers(remote: remote, keys: BackupKeyRing(storage: ICloudBackupTestKeychain()))
        XCTAssertEqual(offers, [], "a removed zone means no backup")
        XCTAssertEqual(account.createdZones, 0, "the lookup does not bring the zone back")
        XCTAssertFalse(clearance.accountID.isEmpty)
        XCTAssertEqual(remote.uploads, [])
        XCTAssertTrue(remote.snapshotRecords.isEmpty)
    }

    func testABackupWriteStillCreatesTheZone() async throws {
        let account = Account()
        let write = try await account.clearAccount(policy: policy, zone: .write)
        XCTAssertEqual(account.createdZones, 1)
        let read = try await account.clearAccount(policy: policy, zone: .read)
        XCTAssertEqual(account.createdZones, 1)
        XCTAssertEqual(read.accountID, write.accountID, "the zone use does not change the account")
    }

    func testAnUnusableAccountStopsBeforeTheZone() async {
        let account = Account()
        account.status = .noAccount
        do {
            _ = try await account.clearAccount(policy: policy, zone: .write)
            XCTFail("expected icloudSignedOut")
        } catch {
            XCTAssertEqual(ICloudBackupStoreError(error).failure, .icloudSignedOut)
        }
        XCTAssertEqual(account.createdZones, 0)
    }

    func testOtherListingFailuresAreNotReadAsNoBackup() async {
        final class Failing: ICloudBackupRemote {
            var accountID: String {
                "a"
            }

            func keyVerifiers() async throws -> [BackupKeyVerifier] {
                []
            }

            func existingBlobs(_: [String]) async throws -> [String: ICloudBackupBlob] {
                [:]
            }

            func upload(_: [ICloudBackupStagedBlob]) async throws {}
            func commit(_: ICloudBackupSnapshot, manifest _: URL, keyCheck _: BackupKeyVerifier?) async throws {}
            func snapshots() async throws -> [ICloudBackupSnapshot] {
                throw ICloudBackupFailure.network
            }

            func blobs() async throws -> [(blob: ICloudBackupBlob, created: Date)] {
                []
            }

            func downloadManifest(_: String, to _: URL) async throws {}
            func downloadBlob(_: ICloudBackupBlob, to _: URL) async throws {}
            func delete(snapshotIDs _: [String], blobs _: [ICloudBackupBlob]) async throws {}
        }
        do {
            _ = try await ICloudBackupRestoreSource.offers(remote: Failing(), keys: BackupKeyRing(storage: ICloudBackupTestKeychain()))
            XCTFail("expected network")
        } catch {
            XCTAssertEqual(ICloudBackupStoreError(error).failure, .network)
        }
    }
}
