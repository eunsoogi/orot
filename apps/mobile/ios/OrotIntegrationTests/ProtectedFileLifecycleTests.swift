import Foundation
@testable import Orot
import XCTest

/// Shared protected directory and staged lifecycle checks with synthetic bytes. They run
/// with the separate protected-store runner because hosted volumes may lack file protection.
final class ProtectedFileLifecycleTests: XCTestCase {
    private enum Failure: ProtectedFileFailure, Equatable {
        case directoryUnavailable, invalidIdentifier, fileProtectionUnavailable, backupEligibilityUnavailable, cleanupFailed
    }

    private let main = ProtectedFileVariant(suffix: ".bin", excludedFromBackup: false, derived: false)
    private let preview = ProtectedFileVariant(suffix: ".preview.bin", excludedFromBackup: false, derived: false)
    private let derived = ProtectedFileVariant(suffix: ".derived.bin", excludedFromBackup: true, derived: true)

    func testStageThenCommitRemovesOnlyThatIdentifier() throws {
        let (files, root) = try makeFiles()
        let (gone, kept) = (UUID().uuidString.lowercased(), UUID().uuidString.lowercased())
        try write(files, gone, [main, preview, derived])
        try write(files, kept, [main, preview])
        try files.stage(gone.uppercased())
        XCTAssertEqual(try names(root), names(gone, [main, preview, derived], pending: true).union(names(kept, [main, preview])))
        try files.commit(gone)
        XCTAssertEqual(try names(root), names(kept, [main, preview]))
    }

    func testStageThenRestoreKeepsBytesProtectionAndBackupFlags() throws {
        let (files, root) = try makeFiles()
        let id = UUID().uuidString.lowercased()
        try write(files, id, [main, derived])
        try files.stage(id)
        try files.restore(id)
        XCTAssertEqual(try names(root), names(id, [main, derived]))
        XCTAssertEqual(try Data(contentsOf: files.fileURL(id, main)), bytes(main))
        try assertProtected(files.fileURL(id, main), excluded: false)
        try assertProtected(files.fileURL(id, derived), excluded: true)
    }

    func testRestoreDropsStagedDerivedCopyButNeverReplacesPrimaryFile() throws {
        let (files, root) = try makeFiles()
        let id = UUID().uuidString.lowercased()
        try write(files, id, [main, derived])
        try files.stage(id)
        try Data("newer derived".utf8).write(to: files.fileURL(id, derived))
        try files.restore(id)
        XCTAssertEqual(try Data(contentsOf: files.fileURL(id, derived)), Data("newer derived".utf8))
        XCTAssertEqual(try names(root), names(id, [main, derived]))

        try files.stage(id)
        try Data("collision".utf8).write(to: files.fileURL(id, main))
        XCTAssertThrowsError(try files.restore(id)) { XCTAssertEqual($0 as? Failure, .cleanupFailed) }
        XCTAssertEqual(try Data(contentsOf: files.fileURL(id, main)), Data("collision".utf8))
        XCTAssertEqual(try Data(contentsOf: files.pendingURL(id, main)), bytes(main))
    }

    func testDiscardRemovesPermanentAndStagedFilesOfOneIdentifier() throws {
        let (files, root) = try makeFiles()
        let (gone, kept) = (UUID().uuidString.lowercased(), UUID().uuidString.lowercased())
        try write(files, gone, [main, preview])
        try files.stage(gone)
        try write(files, gone, [main])
        try write(files, kept, [main])
        try files.discard(gone)
        XCTAssertEqual(try names(root), names(kept, [main]))
        XCTAssertThrowsError(try files.discard("not-a-uuid")) { XCTAssertEqual($0 as? Failure, .invalidIdentifier) }
    }

    func testReconcileKeepsRetainedAndRemovesOrphanedFiles() throws {
        let (files, root) = try makeFiles()
        let (kept, orphan, stagedOrphan) = (UUID().uuidString.lowercased(), UUID().uuidString.lowercased(), UUID().uuidString.lowercased())
        for id in [kept, orphan, stagedOrphan] {
            try write(files, id, [main, preview, derived])
        }
        try files.stage(stagedOrphan)
        try Data("partial".utf8).write(to: root.appendingPathComponent(ProtectedFileNames.recoveryPrefix + kept + ".bin"))
        try Data("unrelated".utf8).write(to: root.appendingPathComponent("notes.bin"))
        try files.reconcile(retainedIDs: [kept.uppercased()])
        XCTAssertEqual(try names(root), names(kept, [main, preview, derived]).union(["notes.bin"]))
    }

    /// A crash after `stage` and before `commit` leaves pending files; the next launch, with a
    /// fresh instance, restores those of rows that survived and removes the rest.
    func testCrashBetweenStageAndCommitIsRecoveredAtNextLaunch() throws {
        let (files, root) = try makeFiles()
        let (survived, deleted) = (UUID().uuidString.lowercased(), UUID().uuidString.lowercased())
        for id in [survived, deleted] {
            try write(files, id, [main, preview, derived])
            try files.stage(id)
        }
        let relaunched = StagedProtectedFiles<Failure>(storage: storage(root), variants: [main, preview, derived])
        try relaunched.reconcile(retainedIDs: [survived])
        XCTAssertEqual(try names(root), names(survived, [main, preview, derived]))
        try assertProtected(relaunched.fileURL(survived, preview), excluded: false)
        try assertProtected(relaunched.fileURL(survived, derived), excluded: true)
    }

    func testDirectoryAndFilesUseCompleteProtectionWithEitherBackupFlag() throws {
        for excluded in [false, true] {
            let root = temporaryRoot()
            defer { try? FileManager.default.removeItem(at: root) }
            try requireMedicalDocumentProtectionSupport(root)
            let directory = ProtectedFileDirectory<Failure>(
                fileManager: .default, folder: .mealPhotos, excludedFromBackup: excluded, logLabel: "test-protection", rootOverride: root,
            )
            let file = try directory.prepared().appendingPathComponent("synthetic.bin")
            try Data("synthetic".utf8).write(to: file)
            try directory.protect(file)
            try assertProtected(root, excluded: excluded)
            try assertProtected(file, excluded: excluded)
            guard !excluded else { continue }
            // A store whose files stay in backup may exclude a rebuildable file (meal photos'
            // stamped copy). The reverse is not used: no excluded store keeps a file in backup.
            let derived = root.appendingPathComponent("derived.bin")
            try Data("synthetic".utf8).write(to: derived)
            try directory.protect(derived, excludedFromBackup: true)
            try assertProtected(derived, excluded: true)
        }
    }

    func testCanonicalRecoveryScratchUsesIndependentProtectedTemporaryRoots() throws {
        let probe = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: probe) }
        try requireMedicalDocumentProtectionSupport(probe)

        let first = try XCTUnwrap(CanonicalRecoveryScratch.prepare())
        defer { _ = first.removeAfterClose() }
        let second = try XCTUnwrap(CanonicalRecoveryScratch.prepare())
        defer { _ = second.removeAfterClose() }
        guard first.readyForCopy, second.readyForCopy else {
            XCTFail("Recovery scratch protection was not established")
            return
        }
        let manager = FileManager.default
        let temporary = manager.temporaryDirectory.resolvingSymlinksInPath()
        let firstDatabase = URL(fileURLWithPath: first.databasePath)
        let secondDatabase = URL(fileURLWithPath: second.databasePath)
        let firstRoot = firstDatabase.deletingLastPathComponent().resolvingSymlinksInPath()
        let secondRoot = secondDatabase.deletingLastPathComponent().resolvingSymlinksInPath()
        XCTAssertNotEqual(firstRoot, secondRoot)
        for root in [firstRoot, secondRoot] {
            XCTAssertEqual(root.deletingLastPathComponent(), temporary)
            XCTAssertTrue(root.lastPathComponent.hasPrefix("orot-database-recovery-"))
            try assertProtected(root, excluded: true)
        }
        XCTAssertEqual(firstDatabase.lastPathComponent, "database.db")
        XCTAssertFalse(first.protectCopiedFiles(), "The main file is required, even for an otherwise prepared scratch")
        for suffix in ["", "-wal", "-journal"] {
            try Data("synthetic".utf8).write(to: URL(fileURLWithPath: first.databasePath + suffix))
        }
        XCTAssertTrue(first.protectCopiedFiles())
        for suffix in ["", "-wal", "-journal"] {
            try assertProtected(URL(fileURLWithPath: first.databasePath + suffix), excluded: true)
        }
        XCTAssertTrue(first.removeAfterClose())
        XCTAssertFalse(manager.fileExists(atPath: firstRoot.path))
        XCTAssertTrue(manager.fileExists(atPath: secondRoot.path))
        XCTAssertTrue(second.removeAfterClose())
        XCTAssertFalse(manager.fileExists(atPath: secondRoot.path))
    }

    func testIdentityPrefersLongerSuffixesAndRejectsOtherNames() {
        let id = UUID().uuidString
        let suffixes = [".bin", ".preview.bin", ".derived.bin"]
        XCTAssertEqual(ProtectedFileNames.identity("\(id).preview.bin", suffixes: suffixes), id.lowercased())
        XCTAssertEqual(ProtectedFileNames.identity("\(id).bin", suffixes: suffixes), id.lowercased())
        XCTAssertNil(ProtectedFileNames.identity("notes.bin", suffixes: suffixes))
        XCTAssertNil(ProtectedFileNames.identity("\(id).txt", suffixes: suffixes))
    }

    private func makeFiles() throws -> (StagedProtectedFiles<Failure>, URL) {
        let root = temporaryRoot()
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        return (StagedProtectedFiles(storage: storage(root), variants: [main, preview, derived]), root)
    }

    private func storage(_ root: URL) -> ProtectedFileDirectory<Failure> {
        ProtectedFileDirectory(fileManager: .default, folder: .mealPhotos, excludedFromBackup: false, logLabel: "test-protection", rootOverride: root)
    }

    private func bytes(_ variant: ProtectedFileVariant) -> Data {
        Data("Synthetic \(variant.suffix)".utf8)
    }

    private func write(_ files: StagedProtectedFiles<Failure>, _ id: String, _ variants: [ProtectedFileVariant]) throws {
        for variant in variants {
            let url = try files.fileURL(id, variant)
            try bytes(variant).write(to: url)
            try files.storage.protect(url, excludedFromBackup: variant.excludedFromBackup)
        }
    }

    private func names(_ root: URL) throws -> Set<String> {
        try Set(FileManager.default.contentsOfDirectory(atPath: root.path))
    }

    private func names(_ id: String, _ variants: [ProtectedFileVariant], pending: Bool = false) -> Set<String> {
        Set(variants.map { (pending ? ProtectedFileNames.pendingPrefix : "") + id + $0.suffix })
    }

    private func assertProtected(_ url: URL, excluded: Bool) throws {
        try assertMedicalDocumentCompleteProtection(url)
        XCTAssertEqual(try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, excluded)
    }

    private func temporaryRoot() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("protected-files-\(UUID().uuidString)", isDirectory: true)
    }
}
