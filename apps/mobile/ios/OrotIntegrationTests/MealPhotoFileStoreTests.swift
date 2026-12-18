import Foundation
@testable import Orot
import UIKit
import XCTest

/// Protected-store checks for meal photos. They run with the separate protected
/// storage integration runner because hosted volumes may not support file protection.
final class MealPhotoFileStoreTests: XCTestCase {
    private let display = Data("Synthetic display bytes".utf8)
    private let thumbnail = Data("Synthetic thumbnail bytes".utf8)

    func testStoredPhotoUsesCompleteProtectionAndStaysInDeviceBackup() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        let store = MealPhotoFileStore(rootDirectory: root)
        let id = UUID().uuidString
        try store.store(display: display, thumbnail: thumbnail, id: id)
        let lower = id.lowercased()
        for url in [root, root.appendingPathComponent("\(lower).jpg"), root.appendingPathComponent("\(lower).thumb.jpg")] {
            try assertMedicalDocumentCompleteProtection(url)
            XCTAssertEqual(try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, false)
        }
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(id, .display)), display)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(id, .thumbnail)), thumbnail)
        XCTAssertThrowsError(try store.store(display: thumbnail, thumbnail: display, id: id)) {
            XCTAssertEqual($0 as? MealPhotoFileStoreFailure, .duplicateIdentifier)
        }
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(id, .display)), display)
    }

    func testStageRestoreAndCommitMoveBothVariantsTogether() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        let store = MealPhotoFileStore(rootDirectory: root)
        let id = UUID().uuidString.lowercased()
        try store.store(display: display, thumbnail: thumbnail, id: id)
        try store.stage(id)
        XCTAssertThrowsError(try store.existingFileURL(id, .display))
        XCTAssertThrowsError(try store.existingFileURL(id, .thumbnail))
        try store.restore(id)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(id, .display)), display)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(id, .thumbnail)), thumbnail)
        try store.stage(id)
        try store.commit(id)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path), [])
    }

    func testReconcileRemovesOrphansAndRestoresRetainedStagedPhotos() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        let store = MealPhotoFileStore(rootDirectory: root)
        let kept = UUID().uuidString.lowercased()
        let stagedKept = UUID().uuidString.lowercased()
        let orphan = UUID().uuidString.lowercased()
        let stagedOrphan = UUID().uuidString.lowercased()
        for id in [kept, stagedKept, orphan, stagedOrphan] {
            try store.store(display: display, thumbnail: thumbnail, id: id)
        }
        try store.stage(stagedKept)
        try store.stage(stagedOrphan)
        try Data("partial".utf8).write(to: root.appendingPathComponent("\(MealPhotoFileStore.recoveryPrefix)\(orphan).jpg"))
        try Data("unrelated".utf8).write(to: root.appendingPathComponent("notes.txt"))

        try store.reconcile(retainedIDs: [kept, stagedKept.uppercased()])

        let names = try Set(FileManager.default.contentsOfDirectory(atPath: root.path))
        XCTAssertEqual(names, [
            "\(kept).jpg", "\(kept).thumb.jpg",
            "\(stagedKept).jpg", "\(stagedKept).thumb.jpg",
            "notes.txt",
        ])
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(stagedKept, .thumbnail)), thumbnail)
        try assertMedicalDocumentCompleteProtection(root.appendingPathComponent("\(stagedKept).jpg"))
    }

    func testReconcileContinuesAfterEarlierRetainedPhotoCannotBeRestored() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        let store = MealPhotoFileStore(rootDirectory: root)
        let blocked = "00000000-0000-4000-8000-000000000001"
        let recoverable = "00000000-0000-4000-8000-000000000002"
        for id in [blocked, recoverable] {
            try store.store(display: display, thumbnail: thumbnail, id: id)
            try store.stage(id)
        }
        let permanent = root.appendingPathComponent("\(blocked).jpg")
        let pending = root.appendingPathComponent("\(MealPhotoFileStore.pendingPrefix)\(blocked).jpg")
        let collision = Data("Synthetic existing display".utf8)
        try collision.write(to: permanent, options: .withoutOverwriting)

        XCTAssertThrowsError(try store.reconcile(retainedIDs: [recoverable, blocked])) {
            XCTAssertEqual($0 as? MealPhotoFileStoreFailure, .cleanupFailed)
        }

        XCTAssertEqual(try Data(contentsOf: permanent), collision)
        XCTAssertEqual(try Data(contentsOf: pending), display)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(recoverable, .display)), display)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(recoverable, .thumbnail)), thumbnail)
        try assertMedicalDocumentCompleteProtection(store.existingFileURL(recoverable, .display))
    }

    /// Deleting one meal photo moves or removes only its own stamped copy, which stays protected
    /// and out of device backup through undo; another meal's three files are never touched.
    func testStampedCopyFollowsOnlyItsPhotoAndStaysOutOfDeviceBackup() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        let store = MealPhotoFileStore(rootDirectory: root)
        let deleted = UUID().uuidString.lowercased()
        let other = UUID().uuidString.lowercased()
        for id in [deleted, other] {
            try store.store(display: display, thumbnail: thumbnail, id: id)
            _ = try store.writeStamped(Data("Synthetic stamped bytes".utf8), id: id, key: "key")
        }
        let stampedSuffix = MealPhotoFileStore.Variant.stamped.suffix
        let legacySuffix = MealPhotoFileStore.Variant.legacyStamp.suffix
        let otherNames: Set = ["\(other).jpg", "\(other).thumb.jpg", "\(other)\(stampedSuffix)"]
        try store.stage(deleted)
        XCTAssertNil(try store.freshStampedFileURL(deleted, key: "key"))
        try store.restore(deleted)
        let stamped = try XCTUnwrap(store.freshStampedFileURL(deleted, key: "key"))
        XCTAssertEqual(stamped.lastPathComponent, "\(deleted)\(stampedSuffix)")
        try assertMedicalDocumentCompleteProtection(stamped)
        XCTAssertEqual(try stamped.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertEqual(try store.existingFileURL(deleted, .display).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, false)
        try store.stage(deleted)
        try store.commit(deleted)
        XCTAssertEqual(try Set(FileManager.default.contentsOfDirectory(atPath: root.path)), otherNames)
        // Reconcile must remove both current and retired legacy stamped leftovers for deleted photos.
        try Data("leftover".utf8).write(to: root.appendingPathComponent("\(deleted)\(stampedSuffix)"))
        try Data("legacy-leftover".utf8).write(to: root.appendingPathComponent("\(deleted)\(legacySuffix)"))
        try store.reconcile(retainedIDs: [other])
        XCTAssertEqual(try Set(FileManager.default.contentsOfDirectory(atPath: root.path)), otherNames)
        XCTAssertNotNil(try store.freshStampedFileURL(other, key: "key"))
    }

    /// A present but weaker FileManager value never enters the absent-metadata fallback.
    func testKnownWeakerProtectionIsRejected() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        XCTAssertThrowsError(try MealPhotoFileStore(fileManager: WeakerProtectionFileManager(), rootDirectory: root).protect(root)) {
            XCTAssertEqual($0 as? MealPhotoFileStoreFailure, .fileProtectionUnavailable)
        }
        XCTAssertThrowsError(try MealPhotoFileStore(rootDirectory: root).store(display: display, thumbnail: thumbnail, id: "not-a-uuid"))
    }

    /// Files written before the shared lifecycle, under the literal names and attributes that
    /// version used, are still found, restored and reconciled with their bytes and flags kept.
    func testFilesWrittenBeforeSharedLifecycleAreStillFound() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        let (kept, staged, orphan) = ("00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b", "00000000-0000-4000-8000-00000000000c")
        let legacy: [(String, Data, Bool)] = [
            ("\(kept).jpg", display, false), ("\(kept).thumb.jpg", thumbnail, false), ("\(kept).capture-v2.jpg", Data("stamp".utf8), true),
            (".pending-delete-\(staged).jpg", display, false), (".pending-delete-\(staged).thumb.jpg", thumbnail, false),
            ("\(orphan).jpg", display, false), ("\(orphan).stamped.jpg", Data("old".utf8), true), (".recovery-\(kept).capture-v2.jpg", Data("part".utf8), true),
        ]
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
        for (name, data, excluded) in legacy {
            var url = root.appendingPathComponent(name)
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            var values = URLResourceValues()
            values.isExcludedFromBackup = excluded
            try url.setResourceValues(values)
        }
        let store = MealPhotoFileStore(rootDirectory: root)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(kept.uppercased(), .display)), display)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(kept, .thumbnail)), thumbnail)
        try store.reconcile(retainedIDs: [kept, staged])
        XCTAssertEqual(try Set(FileManager.default.contentsOfDirectory(atPath: root.path)), [
            "\(kept).jpg", "\(kept).thumb.jpg", "\(kept).capture-v2.jpg", "\(staged).jpg", "\(staged).thumb.jpg",
        ])
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(staged, .display)), display)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(staged, .thumbnail)), thumbnail)
        for (id, variant, excluded) in [(kept, MealPhotoFileStore.Variant.stamped, true), (staged, .display, false), (staged, .thumbnail, false)] {
            let url = try store.existingFileURL(id, variant)
            try assertMedicalDocumentCompleteProtection(url)
            XCTAssertEqual(try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, excluded)
        }
        try store.stage(kept)
        try store.restore(kept)
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(kept, .stamped)), Data("stamp".utf8))
    }

    /// Use different readable text for the clean, thumbnail and stamped variants.
    /// The package source must read clean pixels, never UI derivatives.
    @MainActor
    func testMenuPackageLabelsComeFromCleanDisplayPixels() throws {
        let root = temporaryRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try requireMedicalDocumentProtectionSupport(root)
        let store = MealPhotoFileStore(rootDirectory: root)
        let id = UUID().uuidString.lowercased()
        let display = try labelImage("BLUE SPRING STRAWBERRY YOGURT")
        try store.store(display: display, thumbnail: labelImage("THUMBNAIL TEXT"), id: id)
        _ = try store.writeStamped(labelImage("STAMPED SCREEN TEXT"), id: id, key: "synthetic")
        let groups = MealMenuRecognitionPhotoModule.packageLabelGroups([id], store: store)
        let lines = groups.flatMap(\.lines)
        XCTAssertEqual(groups.map { $0.complete ? $0.photoId : "" }, [id])
        XCTAssertEqual(lines.map { $0.uppercased() }, ["BLUE SPRING STRAWBERRY YOGURT"])
        XCTAssertTrue(MealMenuRecognitionPhotoModule.packageLabelGroups(Array(repeating: id, count: 4), store: store).isEmpty)
        let observations: [[(text: String, confidence: Float)?]] = [
            (1 ... 9).map { (String($0), 0.99) },
            [("서울우유요구르트", 0.79), ("빙그레 바나나맛우유", 0.8)],
            [(String(repeating: "X", count: 61), 0.99), ("THIRD LABEL", 0.99)],
        ]
        let bounded = MealMenuRecognitionPhotoModule.packageLabelGroups(["0", "1", "2"]) {
            MedicalDocumentTextRecognition.retainConfidentLines(observations[Int($0)!], minimumConfidence: 0.8)
        }
        XCTAssertEqual(bounded.map(\.complete), [false, false, false])
        XCTAssertEqual(bounded.map(\.lines.count), [8, 1, 1])
        XCTAssertEqual(bounded[1].lines, ["빙그레 바나나맛우유"])
        XCTAssertEqual(bounded.last?.lines.last, "THIRD LABEL")
    }

    @MainActor
    private func labelImage(_ label: String) throws -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: CGSize(width: 1800, height: 500), format: format).image { renderer in
            UIColor.white.setFill()
            renderer.cgContext.fill(CGRect(x: 0, y: 0, width: 1800, height: 500))
            (label as NSString).draw(at: CGPoint(x: 100, y: 190), withAttributes: [
                .font: UIFont.monospacedSystemFont(ofSize: 64, weight: .bold),
                .foregroundColor: UIColor.black,
            ])
        }
        return try XCTUnwrap(image.jpegData(compressionQuality: 0.94))
    }

    private func temporaryRoot() -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("meal-photo-store-\(UUID().uuidString)", isDirectory: true)
    }
}

private final class WeakerProtectionFileManager: FileManager {
    override func attributesOfItem(atPath path: String) throws -> [FileAttributeKey: Any] {
        var attributes = try super.attributesOfItem(atPath: path)
        attributes[.protectionKey] = FileProtectionType.completeUntilFirstUserAuthentication
        return attributes
    }
}
