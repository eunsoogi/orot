import Foundation
@testable import NativeSwiftRegressions
import XCTest

/// Synthetic files in a private temporary root; no app or user folder is opened.
final class LocalDataFilesTests: XCTestCase {
    private var root = URL(fileURLWithPath: "/")
    private var roots: [LocalDataFolders.Base: URL] {
        Dictionary(uniqueKeysWithValues: LocalDataFolders.Base.allCases.map { ($0, root.appendingPathComponent($0.rawValue)) })
    }

    private let keptSupport = ["ICloudBackup/status.json", "ICloudBackup/ledger.json", "ColdOverviewTrace/starts.json"]
    private let keptModels = LocalE5ModelAssets.cacheFiles.sorted()
    private let keptExternal = ["caches/nonOrot/item", "temporary/nonOrot/item", "temporary/orot-e5-active.partial", "temporary/orot-e5-abandoned.partial"]
    private var modelRevision: String {
        LocalE5ModelAssets.revision
    }

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("orot-local-data-\(UUID().uuidString)")
        // A literal unregistered store prevents a vacuous regression pass.
        for name in ["RecordingCaptures", "Recordings", "RecordingDeletionStaging", "MedicalDocuments", "ConversationSentPhotos", "MealPhotos",
                     "PreservedBeforeRestore", "ICloudBackup/Staging", "ICloudBackup/Restore", "FutureStore"]
        {
            try write(.support, "\(name)/file-1.bin")
            try write(.support, "\(name)/nested/file-2.bin")
        }
        for name in ["SpeechTranscription", "Orot/FutureStore"] {
            try write(.caches, "\(name)/file-1.bin")
            try write(.caches, "\(name)/nested/file-2.bin")
        }
        for name in ["OrotRecordingExports", "OrotMealPhotoExports", "Orot/FutureStore"] {
            try write(.temporary, "\(name)/file-1.bin")
            try write(.temporary, "\(name)/nested/file-2.bin")
        }
        try write(.support, "RecordingCaptures/take.m4a.stopped")
        try write(.support, ".pending-recording-take.m4a")
        try write(.support, "other.plist")
        try write(.support, "ICloudBackup/unlisted.bin")
        try write(.support, "ColdOverviewTrace/unlisted.bin")
        try write(.caches, "orot-local-embeddings/\(modelRevision)/onnx/unlisted.bin")
        for name in keptSupport {
            try write(.support, name)
        }
        for name in keptModels {
            try write(.caches, name)
        }
        for name in keptExternal {
            let parts = split(name)
            try write(parts.0, parts.1)
        }
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: root)
    }

    private func split(_ path: String) -> (LocalDataFolders.Base, String) {
        let parts = path.split(separator: "/", maxSplits: 1)
        return (LocalDataFolders.Base(rawValue: String(parts[0]))!, String(parts[1]))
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
        (keptSupport.map { "support/\($0)" } + keptModels.map { "caches/\($0)" } + keptExternal).sorted()
    }

    private func files(remove: ((URL) throws -> Void)? = nil,
                       before: ((String) throws -> Void)? = nil,
                       after: ((String) throws -> Void)? = nil) -> LocalDataFiles
    {
        LocalDataFiles(roots: roots, modelFiles: Set(keptModels), removeItem: remove,
                       prepareQuarantine: { try FileManager.default.createDirectory(at: $0, withIntermediateDirectories: true) },
                       beforeRelocation: before, afterRelocation: after)
    }

    func testUnlistedAppContentIsRemovedAndNamedKeptAndExternalEntriesStay() throws {
        XCTAssertEqual(try files().removeAll(), [])
        XCTAssertEqual(try left(), onlyKept)
        XCTAssertFalse(try FileManager.default.fileExists(atPath: XCTUnwrap(roots[.support]?.appendingPathComponent("FutureStore").path)))
        XCTAssertFalse(try FileManager.default.fileExists(atPath: XCTUnwrap(roots[.caches]?.appendingPathComponent("Orot/FutureStore").path)))
        XCTAssertFalse(try FileManager.default.fileExists(atPath: XCTUnwrap(roots[.temporary]?.appendingPathComponent("Orot/FutureStore").path)))
        // Running again on an empty device, and on one without the folders, is not a failure.
        XCTAssertEqual(try files().removeAll(), [])
        XCTAssertEqual(try left(), onlyKept)
    }

    func testEachFailingFileIsNamedAndRemovedLaterWithoutTouchingNewerFiles() throws {
        var attempts: [String] = []
        _ = try files(remove: { _ in }, before: { attempts.append($0) }).removeAll()
        XCTAssertTrue(attempts.first?.hasSuffix(".stopped") == true, "A stop receipt must go before its audio.")
        for failing in attempts {
            try tearDownWithError()
            try setUpWithError()
            var current = ""
            let first = files(remove: { url in
                if current == failing {
                    throw CocoaError(.fileWriteNoPermission)
                }
                try FileManager.default.removeItem(at: url)
            }, before: { current = $0 })
            let pending = try first.removeAll()
            XCTAssertEqual(pending.count, 1, failing)
            XCTAssertNotNil(LocalDataQuarantine.Receipt(opaque: pending.first ?? ""))
            let (base, path) = split(failing)
            let parent = (path as NSString).deletingLastPathComponent
            let newer = parent.isEmpty ? "newer.bin" : "\(parent)/newer.bin"
            try write(base, newer)
            try write(base, path) // exact old name reused after the clear
            let replacement = try XCTUnwrap(roots[base]?.appendingPathComponent(path))
            try Data("new replacement".utf8).write(to: replacement)
            XCTAssertEqual(files().remove(pending), [])
            XCTAssertEqual(try Data(contentsOf: replacement), Data("new replacement".utf8))
            XCTAssertEqual(try left(), (onlyKept + ["\(base.rawValue)/\(newer)", failing]).sorted(), failing)
        }
    }

    func testInterruptedRelocationIsRecoveredWhileAllRemainsOwed() throws {
        enum Interrupted: Error { case before, after }
        XCTAssertThrowsError(try files(before: { _ in throw Interrupted.before }).removeAll())
        var token: String?
        XCTAssertThrowsError(try files(after: { receipt in token = receipt; throw Interrupted.after }).removeAll())
        let receipt = try XCTUnwrap(LocalDataQuarantine.Receipt(opaque: XCTUnwrap(token)))
        XCTAssertTrue(try left().contains(receipt.path))
        XCTAssertEqual(try files().removeAll(), [])
        XCTAssertEqual(try left(), onlyKept)
    }

    func testAnEnumeratedLeafReplacedByDirectoryDoesNotMoveNewContent() throws {
        var changed: URL?
        XCTAssertThrowsError(try files(before: { path in
            let (base, relative) = self.split(path)
            let url = self.roots[base]!.appendingPathComponent(relative)
            try FileManager.default.removeItem(at: url)
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            try Data("new directory content".utf8).write(to: url.appendingPathComponent("new.bin"))
            changed = url
        }).removeAll())
        let directory = try XCTUnwrap(changed)
        XCTAssertEqual(try Data(contentsOf: directory.appendingPathComponent("new.bin")), Data("new directory content".utf8))
    }

    func testReservedOwnerCannotFollowUnexpectedSymlinkOrRecurseReceiptDirectory() throws {
        let outside = root.appendingPathComponent("outside-owner")
        try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
        try Data("outside".utf8).write(to: outside.appendingPathComponent("new.bin"))
        let directory = try LocalDataQuarantine.folder(.support).location(under: XCTUnwrap(roots[.support]))
        XCTAssertThrowsError(try files(before: { _ in
            try FileManager.default.createSymbolicLink(at: directory, withDestinationURL: outside)
        }).removeAll())
        XCTAssertEqual(try Data(contentsOf: outside.appendingPathComponent("new.bin")), Data("outside".utf8))
        try FileManager.default.removeItem(at: directory)
        let receipt = LocalDataQuarantine.Receipt(base: .support, stopped: false)
        let leaf = directory.appendingPathComponent(receipt.token)
        try FileManager.default.createDirectory(at: leaf, withIntermediateDirectories: true)
        try Data("new subtree".utf8).write(to: leaf.appendingPathComponent("new.bin"))
        XCTAssertEqual(files().remove([receipt.opaque]), [receipt.opaque])
        XCTAssertThrowsError(try files().removeAll())
        XCTAssertEqual(try Data(contentsOf: leaf.appendingPathComponent("new.bin")), Data("new subtree".utf8))
    }

    func testLegacyFileReceiptNeverDeletesSamePathReplacement() throws {
        let path = "support/Recordings/file-1.bin"
        XCTAssertEqual(files().remove([path, "support/Recordings/not-present.bin"]), [path])
        let oldRoot = try XCTUnwrap(roots[.support]?.appendingPathComponent("Recordings"))
        let moved = root.appendingPathComponent("other-owner")
        try FileManager.default.moveItem(at: oldRoot, to: moved)
        try FileManager.default.createSymbolicLink(at: oldRoot, withDestinationURL: moved)
        XCTAssertEqual(files().remove([path]), [path], "Cannot prove absence through a replaced owner.")
        XCTAssertTrue(FileManager.default.fileExists(atPath: moved.appendingPathComponent("file-1.bin").path))
        try FileManager.default.removeItem(at: oldRoot)
        XCTAssertEqual(files().remove([path]), [], "An actually absent owner settles the legacy receipt.")
    }

    func testOnlyAdmittedPathsAreAcceptedAndLinksCannotEscape() throws {
        let outside = root.appendingPathComponent("outside")
        try Data("synthetic outside".utf8).write(to: outside)
        let link = try XCTUnwrap(roots[.support]?.appendingPathComponent("Recordings/link"))
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: root)
        let refused = [
            "support/ICloudBackup/status.json", "support/Recordings", "support/Recordings/..",
            "support/Recordings/../other.plist", "support/Recordings/nested/../../other.plist", "documents/Recordings/file-1.bin",
            "/Recordings/file-1.bin", "", "support/", "support/Recordings/link/outside", "caches/nonOrot/item",
        ]
        XCTAssertEqual(files().remove(refused), [])
        XCTAssertTrue(try left().contains("support/other.plist"))
        XCTAssertTrue(try left().contains("support/Recordings/file-1.bin"))
        XCTAssertEqual(try Data(contentsOf: outside), Data("synthetic outside".utf8))
        XCTAssertEqual(try files().removeAll(), [])
        XCTAssertEqual(try Data(contentsOf: outside), Data("synthetic outside".utf8))
        XCTAssertFalse(FileManager.default.fileExists(atPath: link.path))
    }

    func testLegacyDirectoryReceiptCannotDeleteNewerContent() throws {
        let path = "support/Recordings/nested"
        try write(.support, "Recordings/nested/newer.bin")
        XCTAssertEqual(files().remove([path]), [path])
        XCTAssertTrue(try left().contains("support/Recordings/nested/newer.bin"))
    }

    func testRegistryRefusesOutsidePaths() {
        XCTAssertEqual(LocalDataFolders.registered(.support, name: "Recordings", roots: roots), roots[.support]?.appendingPathComponent("Recordings", isDirectory: true))
        XCTAssertNil(LocalDataFolders.registered(.support, name: "../outside", roots: roots))
        XCTAssertNil(LocalDataFolders.registered(.caches, name: "Recordings", roots: roots))
    }

    func testAFolderThatCannotBeListedStopsBeforeAnythingIsRemoved() throws {
        let blocked = try XCTUnwrap(roots[.support]?.appendingPathComponent("MealPhotos"))
        try FileManager.default.removeItem(at: blocked)
        try Data().write(to: blocked)
        let before = try left()
        XCTAssertThrowsError(try files().removeAll())
        XCTAssertEqual(try left(), before)
    }

    func testModelDownloadSweepOnlyRemovesExactPreviousUUIDPartialFiles() throws {
        let temporary = try XCTUnwrap(roots[.temporary])
        let abandoned = "orot-e5-\(UUID().uuidString).partial"
        try write(.temporary, abandoned)
        try write(.temporary, "orot-e5-not-a-uuid.partial")
        let other = try left().filter { $0 != "temporary/\(abandoned)" }
        LocalE5URLSessionDownloader.removeAbandonedFiles(in: temporary)
        XCTAssertEqual(try left(), other)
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
