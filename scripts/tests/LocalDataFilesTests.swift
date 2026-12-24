import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Synthetic files in a private temporary root; no app or user folder is opened.
final class LocalDataFilesTests: XCTestCase {
    private var root = URL(fileURLWithPath: "/")
    private var roots: [LocalDataFolders.Base: URL] {
        Dictionary(uniqueKeysWithValues: LocalDataFolders.Base.allCases.map { ($0, root.appendingPathComponent($0.rawValue)) })
    }

    private let kept = ["ICloudBackup/status.json", "ICloudBackup/ledger.json", "orot-local-embeddings/model.bin", "other.plist"]

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("orot-local-data-\(UUID().uuidString)")
        for (base, name) in LocalDataFolders.all {
            try write(base, "\(name)/file-1.bin")
            try write(base, "\(name)/nested/file-2.bin")
        }
        try write(.support, "RecordingCaptures/take.m4a.stopped")
        try write(.support, ".pending-recording-take.m4a")
        for name in kept {
            try write(.support, name)
        }
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: root)
    }

    private func write(_ base: LocalDataFolders.Base, _ path: String) throws {
        let url = roots[base]!.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("synthetic".utf8).write(to: url)
    }

    private func left() throws -> [String] {
        try FileManager.default.subpathsOfDirectory(atPath: root.path).filter {
            try root.appendingPathComponent($0).resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
        }.sorted()
    }

    private var onlyKept: [String] {
        kept.map { "support/\($0)" }.sorted()
    }

    func testEveryListedFolderIsEmptiedAndNothingElseIsTouched() throws {
        XCTAssertEqual(try LocalDataFiles(roots: roots).removeAll(), [])
        XCTAssertEqual(try left(), onlyKept)
        // Running again on an empty device, and on one without the folders, is not a failure.
        XCTAssertEqual(try LocalDataFiles(roots: roots).removeAll(), [])
    }

    func testEachFailingFileIsNamedAndRemovedLaterWithoutTouchingNewerFiles() throws {
        var attempts: [String] = []
        _ = try LocalDataFiles(roots: roots, removeItem: { attempts.append($0.path) }).removeAll()
        XCTAssertTrue(attempts.first?.hasSuffix(".stopped") == true, "A stop receipt must go before its audio.")
        for failing in attempts {
            try tearDownWithError()
            try setUpWithError()
            let target = "/" + failing.components(separatedBy: "/").suffix(2).joined(separator: "/")
            let first = LocalDataFiles(roots: roots, removeItem: { url in
                if url.path.hasSuffix(target) {
                    throw CocoaError(.fileWriteNoPermission)
                }
                try FileManager.default.removeItem(at: url)
            })
            let pending = try first.removeAll()
            XCTAssertEqual(pending.count, 1, target)
            // Files saved after the deletion are not in the list, so they stay.
            try write(.support, "MealPhotos/newer.jpg")
            XCTAssertEqual(LocalDataFiles(roots: roots).remove(pending), [])
            XCTAssertEqual(try left(), (onlyKept + ["support/MealPhotos/newer.jpg"]).sorted(), target)
        }
    }

    func testOnlyPathsInsideTheListedFoldersAreAccepted() throws {
        let refused = [
            "support/ICloudBackup/status.json", "support/other.plist", "support/Recordings", "support/Recordings/..",
            "support/Recordings/../other.plist", "support/Recordings/nested/../../other.plist", "documents/Recordings/file-1.bin",
            "/Recordings/file-1.bin", "", "support/",
        ]
        XCTAssertEqual(LocalDataFiles(roots: roots).remove(refused), [])
        XCTAssertTrue(try left().contains("support/other.plist"))
        XCTAssertTrue(try left().contains("support/Recordings/file-1.bin"))
    }

    func testAFolderThatCannotBeListedStopsBeforeAnythingIsRemoved() throws {
        let blocked = try XCTUnwrap(roots[.support]?.appendingPathComponent("MealPhotos"))
        try FileManager.default.removeItem(at: blocked)
        try Data().write(to: blocked)
        let before = try left()
        XCTAssertThrowsError(try LocalDataFiles(roots: roots).removeAll())
        XCTAssertEqual(try left(), before)
    }

    func testTheBackupLedgerForgetsFilesAndKeepsTheAccount() {
        var ledger = ICloudBackupLedger(deviceInstallID: "synthetic-install")
        ledger.accountID = "synthetic-account"
        ledger.lastSnapshotID = "synthetic-snapshot"
        ledger.lastFingerprint = "synthetic-fingerprint"
        ledger.digests["recordings/deleted.m4a"] = .init(size: 1, modified: 1, sha256: "00")
        ledger.forgetFiles()
        XCTAssertTrue(ledger.digests.isEmpty)
        XCTAssertNil(ledger.lastFingerprint)
        XCTAssertEqual(ledger.accountID, "synthetic-account")
        XCTAssertEqual(ledger.deviceInstallID, "synthetic-install")
        XCTAssertEqual(ledger.lastSnapshotID, "synthetic-snapshot")
    }
}
