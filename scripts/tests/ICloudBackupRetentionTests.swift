import CryptoKit
import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Shipping retention, cleanup and file set rules with synthetic snapshots.
final class ICloudBackupRetentionTests: XCTestCase {
    private let day: TimeInterval = 86400
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        return calendar
    }

    private func snapshot(_ id: String, daysAgo: Double, device: String = "this") -> ICloudBackupSnapshot {
        ICloudBackupSnapshot(
            snapshotID: id, createdAt: now.addingTimeInterval(-daysAgo * day), schemaVersion: 1,
            keyID: Data(count: 16), deviceInstallID: device, deviceLabel: "", totalCipherSize: 0,
        )
    }

    func testKeepsRecentDailyAndWeeklySnapshotsOfThisDeviceOnly() {
        var snapshots = (0 ..< 5).map { snapshot("today-\($0)", daysAgo: Double($0) * 0.01) }
        snapshots += (1 ..< 40).map { snapshot("day-\($0)", daysAgo: Double($0)) }
        snapshots += [snapshot("day-3-earlier", daysAgo: 3.2), snapshot("other", daysAgo: 60, device: "other")]
        let expired = ICloudBackupRetention.expired(snapshots, deviceInstallID: "this", now: now, calendar: calendar)
        let kept = Set(snapshots.map(\.snapshotID)).subtracting(expired)
        XCTAssertTrue(kept.isSuperset(of: ["today-0", "today-1", "today-2"]), "newest three")
        XCTAssertTrue(kept.isSuperset(of: (1 ..< 7).map { "day-\($0)" }), "one per recent day")
        XCTAssertFalse(kept.contains("today-3"))
        XCTAssertTrue(kept.contains("other"), "another device's snapshot is never expired here")
        XCTAssertLessThanOrEqual(kept.count - 1, 3 + 7 + 4)
        XCTAssertFalse(kept.contains("day-39"))
        XCTAssertTrue(expired.allSatisfy { $0 != "other" })
    }

    /// Weeks are local calendar weeks starting on Monday, and each keeps its
    /// last snapshot (PLANNING_DECISIONS Q3), not rolling seven-day windows.
    func testWeeklySnapshotsFollowLocalMondayWeeks() throws {
        let seoul = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        func at(_ day: Int, _ hour: Int, _ minute: Int = 0, in zone: TimeZone = seoul) throws -> Date {
            var parts = DateComponents(year: 2026, month: day > 30 ? 12 : 11, day: day > 30 ? day - 30 : day, hour: hour, minute: minute)
            parts.timeZone = zone
            return try XCTUnwrap(Calendar(identifier: .gregorian).date(from: parts))
        }
        // Wednesday 16 December 2026, 12:00 in Seoul. "Day 30 + n" is December n.
        let now = try at(46, 12)
        let named: [(String, Date)] = try [
            ("today-1", at(46, 8)), ("today-2", at(46, 9)), ("today-3", at(46, 10)),
            ("w1-sat", at(42, 10)), ("w1-mon", at(37, 9)),
            ("w2-sun", at(36, 23, 30)), ("w2-mon", at(30, 0, 30)),
            ("w3-sun", at(29, 22)), ("w3-mon", at(23, 1)),
            ("before", at(22, 20)),
        ]
        let snapshots = named.map {
            ICloudBackupSnapshot(
                snapshotID: $0.0, createdAt: $0.1, schemaVersion: 1, keyID: Data(count: 16),
                deviceInstallID: "this", deviceLabel: "", totalCipherSize: 0,
            )
        }
        var local = Calendar(identifier: .gregorian)
        local.timeZone = seoul
        local.firstWeekday = 1 // a Sunday-first locale must not move the week start
        let expired = ICloudBackupRetention.expired(snapshots, deviceInstallID: "this", now: now, calendar: local)
        XCTAssertEqual(expired, ["w1-mon", "w2-mon", "w3-mon", "before"])

        // The same instants on a device in UTC fall into other days: Monday
        // 00:30 in Seoul is Sunday 15:30 in UTC, the last of that UTC week.
        var utc = local
        utc.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let expiredInUTC = ICloudBackupRetention.expired(snapshots, deviceInstallID: "this", now: now, calendar: utc)
        XCTAssertFalse(expiredInUTC.contains("w2-mon"))
        XCTAssertTrue(expiredInUTC.contains("w3-sun"))
    }

    func testUnreferencedBlobsWaitForTheOrphanAge() {
        func blob(_ id: String) -> ICloudBackupBlob {
            ICloudBackupBlob(blobID: id, kind: .file, partCount: 1, cipherSize: 1, cipherSHA256: Data(count: 32), keyID: Data(count: 16))
        }
        let blobs = [(blob("used"), now.addingTimeInterval(-9 * day)), (blob("old"), now.addingTimeInterval(-2 * day)), (blob("new"), now)]
        let unused = ICloudBackupRetention.unreferenced(blobs, referenced: ["used"], cutoff: now.addingTimeInterval(-day))
        XCTAssertEqual(unused.map(\.blobID), ["old"])
    }

    func testCleanupRemovesExpiredSnapshotsAndKeepsWhatItCannotRead() async throws {
        let container = try ICloudBackupTestContainer()
        defer { container.remove() }
        let remote = ICloudBackupTestRemote()
        let keychain = ICloudBackupTestKeychain()
        let ledger = container.root.appendingPathComponent("ledger.json")
        try container.write("recordings", "\(UUID().uuidString).m4a", Data("kept".utf8))
        let dropped = try container.write("recordings", "\(UUID().uuidString).m4a", Data("dropped".utf8))
        for index in 0 ..< 5 {
            if index == 1 {
                try FileManager.default.removeItem(at: dropped)
            }
            remote.now = now.addingTimeInterval(Double(index) * 60)
            let staging = container.staging()
            let engine = ICloudBackupEngine(
                remote: remote, keys: BackupKeyRing(storage: keychain), sets: container.sets, staging: staging,
                ledgerURL: ledger, deviceLabel: "iPhone", now: { remote.now.addingTimeInterval(3 * self.day) },
            )
            _ = try await engine.run(container.exportDatabase(staging, Data("db \(index)".utf8)))
        }
        XCTAssertEqual(remote.snapshotRecords.count, 3, "same-day snapshots beyond the newest three expire")
        XCTAssertEqual(remote.deletedSnapshots.count, 2)
        XCTAssertEqual(remote.deletedBlobs.filter { $0.hasPrefix("db-") }.count, 2, "their database blobs go with them")
        XCTAssertEqual(remote.blobRecords.keys.filter { $0.hasPrefix("f-") }.count, 1, "a file no snapshot uses is removed")

        remote.snapshotRecords["snap-foreign"] = (snapshot("snap-foreign", daysAgo: 1, device: "other"), Data([0]))
        try container.write("recordings", "\(UUID().uuidString).m4a", Data("later".utf8))
        let staging = container.staging()
        let result = try await ICloudBackupEngine(
            remote: remote, keys: BackupKeyRing(storage: keychain), sets: container.sets, staging: staging,
            ledgerURL: ledger, deviceLabel: "iPhone", now: { self.now.addingTimeInterval(4 * self.day) },
        ).run(container.exportDatabase(staging, Data("db last".utf8)))
        XCTAssertEqual(result.cleanup, .partial, "an unreadable manifest keeps every file blob")
        XCTAssertNotNil(remote.snapshotRecords["snap-foreign"])
    }

    func testRegistryListsOnlyPermanentFilesOfEachSet() throws {
        let container = try ICloudBackupTestContainer()
        defer { container.remove() }
        XCTAssertEqual(container.sets.map(\.id), ["recordings", "medicalDocuments", "mealPhotos"])
        let id = UUID().uuidString.lowercased()
        for name in ["\(id).jpg", "\(id).thumb.jpg", ".pending-delete-\(id).jpg", ".recovery-\(id).thumb.jpg", "x.jpg", "\(id).png"] {
            try container.write("mealPhotos", name, Data([1]))
        }
        XCTAssertEqual(try container.set("mealPhotos").files().map(\.name), ["\(id).jpg", "\(id).thumb.jpg"])
        for name in ["\(id).pdf", "\(id).heic", "\(id).doc", ".pending-delete-\(id).pdf"] {
            try container.write("medicalDocuments", name, Data([1]))
        }
        XCTAssertEqual(try container.set("medicalDocuments").files().map(\.name), ["\(id).heic", "\(id).pdf"])
        for name in ["\(id.uppercased()).m4a", "\(id).caf", "\(id).wav"] {
            try container.write("recordings", name, Data([1]))
        }
        XCTAssertEqual(try container.set("recordings").files().count, 2)
        XCTAssertEqual(container.set("medicalDocuments").excludedFromDeviceBackup, true)
        XCTAssertEqual(container.set("mealPhotos").excludedFromDeviceBackup, false)
        let missing = BackupFileSet(
            id: "x", directory: container.root.appendingPathComponent("none"), includes: { _ in true },
            restoreProtection: .complete, excludedFromDeviceBackup: false,
        )
        XCTAssertEqual(try missing.files(), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: missing.directory.path), "listing never creates folders")
    }

    /// Derived stamped copies (`<id>.capture-v2.jpg` and legacy `<id>.stamped.jpg`) live in
    /// the meal photo folder and must never enter a backup, in any phase.
    func testMealPhotoSetSkipsStampedExportCopies() throws {
        let container = try ICloudBackupTestContainer()
        defer { container.remove() }
        let id = UUID().uuidString.lowercased()
        let stamped = [
            "\(id).capture-v2.jpg", "\(id.uppercased()).capture-v2.jpg",
            ".pending-delete-\(id).capture-v2.jpg", ".recovery-\(id).capture-v2.jpg",
            "\(id).stamped.jpg", "\(id.uppercased()).stamped.jpg", "\(id).thumb.stamped.jpg", "\(id).stamped.thumb.jpg",
            ".pending-delete-\(id).stamped.jpg", ".recovery-\(id).stamped.jpg",
        ]
        for name in stamped + ["\(id).jpg", "\(id).thumb.jpg"] {
            try container.write("mealPhotos", name, Data([1]))
        }
        let set = container.set("mealPhotos")
        XCTAssertEqual(try set.files().map(\.name), ["\(id).jpg", "\(id).thumb.jpg"])
        for name in stamped {
            XCTAssertFalse(set.accepts(name), name)
        }
    }

    func testManifestRejectsUnsafeNamesAndUnknownVersions() throws {
        let file = ICloudBackupManifest.File(setID: "recordings", name: "a.m4a", blobID: "f-1", plainSHA256: "00", size: 1)
        let manifest = ICloudBackupManifest(
            version: 1, snapshotID: "snap-1", createdAt: now, schemaVersion: 3, deviceInstallID: "d",
            database: .init(blobID: "db-snap-1", plainSHA256: "00", size: 1, snapshotKey: "k"), files: [file],
        )
        XCTAssertEqual(try ICloudBackupManifest.decode(manifest.encoded()), manifest)
        for bad in ["../a", ".hidden", "a/b", ""] {
            let unsafe = ICloudBackupManifest(
                version: 1, snapshotID: "s", createdAt: now, schemaVersion: 1, deviceInstallID: "d", database: manifest.database,
                files: [.init(setID: "recordings", name: bad, blobID: "f", plainSHA256: "00", size: 1)],
            )
            XCTAssertThrowsError(try ICloudBackupManifest.decode(unsafe.encoded()), bad)
        }
        let duplicate = ICloudBackupManifest(
            version: 1, snapshotID: "s", createdAt: now, schemaVersion: 1, deviceInstallID: "d", database: manifest.database, files: [file, file],
        )
        XCTAssertThrowsError(try ICloudBackupManifest.decode(duplicate.encoded()))
        var future = try XCTUnwrap(try JSONSerialization.jsonObject(with: manifest.encoded()) as? [String: Any])
        future["version"] = 2
        XCTAssertThrowsError(try ICloudBackupManifest.decode(JSONSerialization.data(withJSONObject: future))) {
            XCTAssertEqual($0 as? ICloudBackupManifestError, .unsupportedVersion)
        }
        let key = SymmetricKey(data: Data(repeating: 1, count: 32))
        XCTAssertEqual(ICloudBackupNames.fileBlobID(plainSHA256: Data(count: 32), backupKey: key).count, 42)
        XCTAssertNotEqual(
            ICloudBackupNames.fileBlobID(plainSHA256: Data(count: 32), backupKey: key),
            ICloudBackupNames.fileBlobID(plainSHA256: Data(count: 32), backupKey: SymmetricKey(data: Data(repeating: 2, count: 32))),
        )
    }
}
