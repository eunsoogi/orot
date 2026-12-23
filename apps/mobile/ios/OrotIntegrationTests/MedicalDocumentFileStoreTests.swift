import Foundation
@testable import Orot
import React
import XCTest

/// Medical document store on the shared protected file lifecycle. Bridge codes, the restore
/// rollback and crash recovery are checked with synthetic bytes on the protected-store runner.
final class MedicalDocumentFileStoreTests: XCTestCase {
    private let bytes = Data("Synthetic protected document".utf8)

    /// Every failure path sends the same bridge code as before the shared lifecycle.
    func testEachFailurePathKeepsItsBridgeCode() throws {
        let root = try protectedRoot()
        let id = UUID().uuidString.lowercased()
        let pending = root.appendingPathComponent(".pending-delete-\(id).txt")
        let permanent = root.appendingPathComponent("\(id).txt")
        let real = MedicalDocumentFileStore(rootDirectory: root)
        let cases: [(String, String, () throws -> Void)] = [
            ("directory creation", "FILE_PROTECTION_UNAVAILABLE", {
                let store = MedicalDocumentFileStore(fileManager: FailingFileManager(failing: .create), rootDirectory: root.appendingPathComponent("missing"))
                try store.store(data: self.bytes, identifier: id, fileExtension: "txt")
            }),
            ("protection", "FILE_PROTECTION_UNAVAILABLE", {
                try MedicalDocumentFileStore(fileManager: FailingFileManager(failing: .fileProtection), rootDirectory: root)
                    .store(data: self.bytes, identifier: UUID().uuidString, fileExtension: "txt")
            }),
            ("backup exclusion", "FILE_PROTECTION_UNAVAILABLE", { throw MedicalDocumentFileStoreFailure.backupEligibilityUnavailable }),
            ("move in stage", "IMPORT_FAILED", {
                try real.store(data: self.bytes, identifier: id, fileExtension: "txt")
                try MedicalDocumentFileStore(fileManager: FailingFileManager(failing: .move), rootDirectory: root).stage(id)
            }),
            ("existing pending file in stage", "CLEANUP_FAILED", {
                try self.bytes.write(to: pending)
                defer { try? FileManager.default.removeItem(at: pending) }
                try real.stage(id)
            }),
            ("move in restore", "IMPORT_FAILED", {
                try real.stage(id)
                try MedicalDocumentFileStore(fileManager: FailingFileManager(failing: .move), rootDirectory: root).restore(id)
            }),
            ("existing permanent file in restore", "CLEANUP_FAILED", {
                try self.bytes.write(to: permanent)
                defer { try? FileManager.default.removeItem(at: permanent) }
                try real.restore(id)
            }),
            ("removal in commit", "CLEANUP_FAILED", {
                try MedicalDocumentFileStore(fileManager: FailingFileManager(failing: .remove), rootDirectory: root).commit(id)
            }),
            ("removal in discard", "CLEANUP_FAILED", {
                try MedicalDocumentFileStore(fileManager: FailingFileManager(failing: .remove), rootDirectory: root).discard(id)
            }),
            ("invalid identifier", "IMPORT_FAILED", { try real.stage("not-a-uuid") }),
        ]
        XCTAssertEqual(MedicalDocumentFileStoreFailure.backupEligibilityUnavailable, .fileProtectionUnavailable)
        for (path, expected, body) in cases {
            XCTAssertThrowsError(try body(), path) { error in
                var code: String?
                MedicalDocumentImportErrorMapper.reject({ received, _, _ in code = received }, error: error)
                XCTAssertEqual(code, expected, path)
            }
        }
        XCTAssertEqual(try Data(contentsOf: pending), bytes)
    }

    /// An original whose protection cannot be verified after the move stays staged only.
    func testRestoreWithProtectionFailureLeavesFileUnderPendingNameOnly() throws {
        let root = try protectedRoot()
        let id = UUID().uuidString.lowercased()
        let store = MedicalDocumentFileStore(rootDirectory: root)
        try store.store(data: bytes, identifier: id, fileExtension: "pdf")
        try store.stage(id)
        let weaker = MedicalDocumentFileStore(fileManager: FailingFileManager(failing: .fileProtection), rootDirectory: root)
        XCTAssertThrowsError(try weaker.restore(id)) {
            XCTAssertEqual($0 as? MedicalDocumentFileStoreFailure, .fileProtectionUnavailable)
        }
        XCTAssertEqual(try names(root), [".pending-delete-\(id).pdf"])
        XCTAssertEqual(try Data(contentsOf: root.appendingPathComponent(".pending-delete-\(id).pdf")), bytes)
    }

    /// One unrecoverable document does not block the recovery of the others; files without
    /// a retained row and interrupted recovery copies go in the same pass.
    func testReconcileRestoresLaterDocumentsAfterFirstRestoreFails() throws {
        let root = try protectedRoot()
        let store = MedicalDocumentFileStore(rootDirectory: root)
        let (blocked, recoverable) = ("00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002")
        let orphan = UUID().uuidString.lowercased()
        for id in [blocked, recoverable] {
            try store.store(data: bytes, identifier: id, fileExtension: "txt")
            try store.stage(id)
        }
        try store.store(data: bytes, identifier: orphan, fileExtension: "png")
        let collision = Data("Synthetic existing original".utf8)
        try collision.write(to: root.appendingPathComponent("\(blocked).txt"))
        try bytes.write(to: root.appendingPathComponent(".recovery-\(UUID().uuidString.lowercased()).txt"))

        XCTAssertThrowsError(try store.reconcile(sourceIDs: [blocked, recoverable])) {
            XCTAssertEqual($0 as? MedicalDocumentFileStoreFailure, .cleanupFailed)
        }

        XCTAssertEqual(try names(root), ["\(blocked).txt", ".pending-delete-\(blocked).txt", "\(recoverable).txt"])
        XCTAssertEqual(try Data(contentsOf: root.appendingPathComponent("\(blocked).txt")), collision)
        XCTAssertEqual(try Data(contentsOf: root.appendingPathComponent("\(recoverable).txt")), bytes)
        try assertMedicalDocumentCompleteProtection(root.appendingPathComponent("\(recoverable).txt"))
    }

    /// Files written before the shared lifecycle, under the literal names and attributes that
    /// version used, are found, restored and reconciled with their bytes and flags kept.
    func testFilesWrittenBeforeSharedLifecycleAreStillFound() throws {
        let root = try protectedRoot()
        let (kept, staged) = ("00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b")
        let (orphan, upperOrphan) = ("00000000-0000-4000-8000-00000000000c", "00000000-0000-4000-8000-00000000000D")
        for name in ["\(kept).pdf", ".pending-delete-\(staged).txt", "\(orphan).heic", "\(upperOrphan).JPG", ".recovery-\(kept).pdf", "notes.txt"] {
            var url = root.appendingPathComponent(name)
            try bytes.write(to: url, options: [.atomic, .completeFileProtection])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try url.setResourceValues(values)
        }
        let store = MedicalDocumentFileStore(rootDirectory: root)
        XCTAssertEqual(try store.permanentFiles(for: kept).map(\.lastPathComponent), ["\(kept).pdf"])

        try store.reconcile(sourceIDs: [kept.uppercased(), staged])

        XCTAssertEqual(try names(root), ["\(kept).pdf", "\(staged).txt", "notes.txt"])
        for name in ["\(kept).pdf", "\(staged).txt"] {
            let url = root.appendingPathComponent(name)
            XCTAssertEqual(try Data(contentsOf: url), bytes)
            try assertMedicalDocumentCompleteProtection(url)
            XCTAssertEqual(try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        }
        try store.stage(kept)
        try store.restore(kept)
        XCTAssertEqual(try Data(contentsOf: root.appendingPathComponent("\(kept).pdf")), bytes)
    }

    /// Compare-and-stage requires an exact byte hash and binds restore/commit to a one-use receipt.
    func testStageIncarnationVerifiesHashAndUsesOneTimeReceipt() throws {
        let root = try protectedRoot()
        let id = UUID().uuidString.lowercased()
        let store = MedicalDocumentFileStore(rootDirectory: root)
        try store.store(data: bytes, identifier: id, fileExtension: "pdf")
        let hash = MedicalDocumentFileStore.contentHash(bytes)

        let restoreReceipt = try store.stageIncarnation(id, expectedContentHash: hash)
        XCTAssertEqual(try names(root), [".pending-delete-\(id).pdf"])
        try store.restoreIncarnation(receiptID: restoreReceipt)
        XCTAssertEqual(try names(root), ["\(id).pdf"])
        XCTAssertThrowsError(try store.restoreIncarnation(receiptID: restoreReceipt)) { error in
            XCTAssertEqual(error as? MedicalDocumentFileStoreFailure, .staleReceipt)
        }

        let commitReceipt = try store.stageIncarnation(id, expectedContentHash: hash)
        try store.commitIncarnation(receiptID: commitReceipt)
        XCTAssertEqual(try names(root), [])
        XCTAssertThrowsError(try store.commitIncarnation(receiptID: commitReceipt)) { error in
            var code: String?
            MedicalDocumentImportErrorMapper.reject({ received, _, _ in code = received }, error: error)
            XCTAssertEqual(code, "STALE_DOCUMENT")
        }
    }

    /// Hash mismatch, ambiguous files, replacement collisions, and absent-original no-op receipts never delete another file.
    func testStageIncarnationProtectsReplacedOrAmbiguousFiles() throws {
        let root = try protectedRoot()
        let id = UUID().uuidString.lowercased()
        let store = MedicalDocumentFileStore(rootDirectory: root)
        let replacement = Data("Synthetic replacement document".utf8)
        let originalHash = MedicalDocumentFileStore.contentHash(bytes)
        let replacementHash = MedicalDocumentFileStore.contentHash(replacement)

        // Absent original mints a no-op receipt that cannot delete a file written later under the same UUID.
        let noopReceipt = try store.stageIncarnation(id, expectedContentHash: originalHash)
        try store.store(data: replacement, identifier: id, fileExtension: "pdf")
        try store.commitIncarnation(receiptID: noopReceipt)
        XCTAssertEqual(try Data(contentsOf: root.appendingPathComponent("\(id).pdf")), replacement)

        // Hash mismatch refuses to stage without touching the replacement file.
        XCTAssertThrowsError(try store.stageIncarnation(id, expectedContentHash: originalHash)) { error in
            XCTAssertEqual(error as? MedicalDocumentFileStoreFailure, .incarnationMismatch)
        }
        XCTAssertEqual(try names(root), ["\(id).pdf"])

        // Restore never overwrites a replacement permanent file written under the same UUID.
        let receipt = try store.stageIncarnation(id, expectedContentHash: replacementHash)
        try store.store(data: bytes, identifier: id, fileExtension: "pdf")
        XCTAssertThrowsError(try store.restoreIncarnation(receiptID: receipt)) { error in
            XCTAssertEqual(error as? MedicalDocumentFileStoreFailure, .cleanupFailed)
        }
        XCTAssertEqual(try Data(contentsOf: root.appendingPathComponent("\(id).pdf")), bytes)
    }

    private func protectedRoot() throws -> URL {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("medical-store-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        return root
    }

    private func names(_ root: URL) throws -> Set<String> {
        try Set(FileManager.default.contentsOfDirectory(atPath: root.path))
    }
}

/// Fails one file operation with a non-store error, or reports weaker protection for files.
private final class FailingFileManager: FileManager {
    enum Operation { case create, move, remove, fileProtection }
    private let failing: Operation

    init(failing: Operation) {
        self.failing = failing
        super.init()
    }

    override func createDirectory(at url: URL, withIntermediateDirectories: Bool, attributes: [FileAttributeKey: Any]? = nil) throws {
        if failing == .create {
            throw CocoaError(.fileWriteNoPermission)
        }
        try super.createDirectory(at: url, withIntermediateDirectories: withIntermediateDirectories, attributes: attributes)
    }

    override func moveItem(at source: URL, to destination: URL) throws {
        if failing == .move {
            throw CocoaError(.fileWriteUnknown)
        }
        try super.moveItem(at: source, to: destination)
    }

    override func removeItem(at url: URL) throws {
        if failing == .remove {
            throw CocoaError(.fileWriteNoPermission)
        }
        try super.removeItem(at: url)
    }

    override func attributesOfItem(atPath path: String) throws -> [FileAttributeKey: Any] {
        var attributes = try super.attributesOfItem(atPath: path)
        if failing == .fileProtection, attributes[.type] as? FileAttributeType == .typeRegular {
            attributes[.protectionKey] = FileProtectionType.completeUntilFirstUserAuthentication
        }
        return attributes
    }
}
