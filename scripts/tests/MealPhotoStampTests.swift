import CoreGraphics
import CoreText
import Foundation
import ImageIO
@testable import NativeSwiftRegressions
import UniformTypeIdentifiers
import XCTest

/// Host regressions for stamped meal photos: the shipping renderer and file store run on
/// macOS with synthetic images only. They prove pixel size, absent metadata, a changed
/// lower-left corner, one-line fitting, key freshness, the backup exclusion, and that every
/// file phase handles `<id>.stamped.jpg` for the given photo only. They cannot show how the
/// text looks on real food photos.
final class MealPhotoStampTests: XCTestCase {
    func testCloudPreviewUsesBoundedPixelsAndRequiresSameAssetRevision() throws {
        let date = Date(timeIntervalSince1970: 123)
        let token = try XCTUnwrap(MealPhotoProcessor.cloudRevision(id: "a", created: date, modified: date))
        XCTAssertNil(MealPhotoProcessor.cloudRevision(id: "a", created: date, modified: nil))
        XCTAssertNotEqual(token, MealPhotoProcessor.cloudRevision(id: "b", created: date, modified: date))
        XCTAssertNotEqual(token, MealPhotoProcessor.cloudRevision(id: "a", created: date, modified: date.addingTimeInterval(1)))
        let source = try MealPhotoStampFixtures.jpeg(width: 1400, height: 700, white: 1)
        let jpeg = try MealPhotoProcessor.classificationThumbnail(source)
        XCTAssertNotEqual(token, MealPhotoProcessor.contentHash(source))
        let image = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
        XCTAssertEqual(CGImageSourceGetType(image) as String?, UTType.jpeg.identifier)
        let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any])
        XCTAssertEqual(properties[kCGImagePropertyPixelWidth] as? Int, 512)
        XCTAssertEqual(properties[kCGImagePropertyPixelHeight] as? Int, 256)
        XCTAssertNil(properties[kCGImagePropertyGPSDictionary])
        XCTAssertNil(properties[kCGImagePropertyTIFFDictionary])
    }

    private let sizes = [
        (2048, 1536), (1536, 2048), (2048, 2048), (2048, 1152), (1152, 2048),
        (800, 600), (400, 400), (2048, 682), (682, 2048), (120, 900),
    ]

    func testStampedCopyKeepsPixelSizeHasNoMetadataAndChangesOnlyTheLowerLeft() throws {
        for (width, height) in sizes {
            let source = try MealPhotoStampFixtures.jpeg(width: width, height: height, white: 1)
            let stamped = try MealPhotoStamper.stamp(source, text: "2026. 12. 7. (월) 오후 12:34")
            let image = try XCTUnwrap(CGImageSourceCreateWithData(stamped as CFData, nil))
            let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any])
            XCTAssertEqual(properties[kCGImagePropertyPixelWidth] as? Int, width)
            XCTAssertEqual(properties[kCGImagePropertyPixelHeight] as? Int, height)
            for key in [kCGImagePropertyGPSDictionary, kCGImagePropertyTIFFDictionary, kCGImagePropertyIPTCDictionary] {
                XCTAssertNil(properties[key], "\(width)x\(height) carries \(key)")
            }
            // ImageIO always reports the decoded size and color space under Exif; nothing else may appear.
            let exif = (properties[kCGImagePropertyExifDictionary] as? [CFString: Any]) ?? [:]
            XCTAssertEqual(Set(exif.keys.map { $0 as String }).subtracting([
                kCGImagePropertyExifColorSpace, kCGImagePropertyExifPixelXDimension, kCGImagePropertyExifPixelYDimension,
            ].map { $0 as String }), [], "\(width)x\(height) carries Exif fields")
            XCTAssertEqual(CGImageSourceGetCount(image), 1)
            let pixels = try MealPhotoStampFixtures.luminance(stamped)
            let fitted = MealPhotoStamper.fit(text: "2026. 12. 7. (월) 오후 12:34", width: CGFloat(width), height: CGFloat(height))
            let pill = MealPhotoStamper.pillRect(layout: fitted.layout, metrics: fitted.metrics)
            // A dark pill on white: its left edge area is clearly darker, the far corner stays white.
            let insideX = Int(pill.minX + pill.height / 2)
            let insideY = height - 1 - Int(pill.minY + 1)
            XCTAssertLessThan(pixels(insideX, insideY), 0.5, "\(width)x\(height) lower-left unchanged")
            XCTAssertGreaterThan(pixels(width - 2, 1), 0.9, "\(width)x\(height) upper-right changed")
        }
    }

    func testTextFitsOnOneLineInsideEveryAspectRatio() {
        let text = "Mon, Dec 7, 2026, 12:34 PM"
        for (width, height) in sizes {
            let fitted = MealPhotoStamper.fit(text: text, width: CGFloat(width), height: CGFloat(height))
            let pill = MealPhotoStamper.pillRect(layout: fitted.layout, metrics: fitted.metrics)
            XCTAssertGreaterThanOrEqual(pill.minX, 6)
            XCTAssertLessThanOrEqual(pill.maxX, CGFloat(width) - fitted.layout.margin + 0.5, "\(width)x\(height) clips")
            XCTAssertEqual(CTLineGetGlyphCount(fitted.line), text.count)
        }
    }

    func testBaseLayoutFollowsTheDesignFormulas() {
        let cases: [(Int, Int, MealPhotoStamper.Layout)] = [
            (2048, 1536, .init(fontSize: 61, margin: 54, padX: 40, padY: 17)),
            (2048, 2048, .init(fontSize: 80, margin: 72, padX: 52, padY: 22)),
            (2048, 1152, .init(fontSize: 46, margin: 40, padX: 30, padY: 13)),
            (800, 600, .init(fontSize: 24, margin: 21, padX: 16, padY: 7)),
            (400, 400, .init(fontSize: 16, margin: 14, padX: 10, padY: 4)),
            (200, 200, .init(fontSize: 14, margin: 12, padX: 9, padY: 4)),
        ]
        for (width, height, expected) in cases {
            XCTAssertEqual(MealPhotoStamper.baseLayout(width: CGFloat(width), height: CGFloat(height)), expected)
        }
    }

    func testRejectsEmptyMultilineAndOverlongText() throws {
        let source = try MealPhotoStampFixtures.jpeg(width: 64, height: 64, white: 1)
        for text in ["", "a\nb", String(repeating: "9", count: 81)] {
            XCTAssertThrowsError(try MealPhotoStamper.stamp(source, text: text)) {
                XCTAssertEqual($0 as? MealPhotoStamper.Failure, .invalidText)
            }
        }
        XCTAssertThrowsError(try MealPhotoStamper.stamp(Data("not an image".utf8), text: "12:34"))
    }

    func testStaleKeysAreNeverReturnedAndRestampingReplacesTheCopy() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let id = try storePhoto(store)
        guard case let .ready(first) = store.ensureStamped(id, text: "오후 12:34", key: "v1|12:34") else {
            return XCTFail("first stamp failed")
        }
        let firstBytes = try Data(contentsOf: first)
        XCTAssertEqual(try store.freshStampedFileURL(id, key: "v1|12:34"), first)
        XCTAssertNil(try store.freshStampedFileURL(id, key: "v1|09:10"))
        guard case let .ready(second) = store.ensureStamped(id, text: "오전 9:10", key: "v1|09:10") else {
            return XCTFail("restamp failed")
        }
        XCTAssertEqual(second, first)
        XCTAssertNotEqual(try Data(contentsOf: second), firstBytes)
        XCTAssertNil(try store.freshStampedFileURL(id, key: "v1|12:34"))
        XCTAssertEqual(try store.freshStampedFileURL(id, key: "v1|09:10"), second)
        // The display copy and thumbnail are never rewritten by stamping.
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(id, .thumbnail)), Data("thumb".utf8))
        XCTAssertEqual(try names(root), ["\(id).jpg", "\(id).thumb.jpg", "\(id).stamped.jpg"])
        try assertBackup(root, id, stampedExcluded: true)
    }

    func testStagedOrMissingDisplayNeverGainsAStampedCopy() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let id = try storePhoto(store)
        try store.stage(id)
        XCTAssertEqual(store.ensureStamped(id, text: "12:34", key: "k"), .missing)
        XCTAssertEqual(store.ensureStamped(UUID().uuidString, text: "12:34", key: "k"), .missing)
        XCTAssertFalse(try names(root).contains { $0.hasSuffix(".stamped.jpg") && !$0.hasPrefix(".") })
    }

    /// Deleting one meal's photo must move or remove only that photo's three files.
    func testEveryPhaseHandlesTheStampedCopyOfTheGivenPhotoOnly() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let deleted = try storePhoto(store)
        let other = try storePhoto(store)
        for id in [deleted, other] {
            XCTAssertEqual(store.ensureStamped(id, text: "12:34", key: "k").isReady, true)
        }
        let otherFiles = ["\(other).jpg", "\(other).thumb.jpg", "\(other).stamped.jpg"]

        try store.stage(deleted)
        XCTAssertEqual(try names(root), Set(otherFiles + ["\(deleted).jpg", "\(deleted).thumb.jpg", "\(deleted).stamped.jpg"]
                .map { $0.hasPrefix(deleted) ? MealPhotoFileStore.pendingPrefix + $0 : $0 }))
        XCTAssertEqual(
            try URL(fileURLWithPath: root.appendingPathComponent(MealPhotoFileStore.pendingPrefix + "\(deleted).stamped.jpg").path)
                .resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true,
        )
        try store.restore(deleted)
        XCTAssertNotNil(try store.freshStampedFileURL(deleted, key: "k"), "undo keeps the stamped copy and its key")
        try assertBackup(root, deleted, stampedExcluded: true)

        try store.stage(deleted)
        try store.commit(deleted)
        XCTAssertEqual(try names(root), Set(otherFiles))

        let orphan = try storePhoto(store)
        XCTAssertEqual(store.ensureStamped(orphan, text: "12:34", key: "k").isReady, true)
        try store.discard(orphan)
        XCTAssertEqual(try names(root), Set(otherFiles))

        // Launch cleanup: a stamped-only leftover, a staged stamped copy without a row, and an
        // interrupted stamped write go; the retained photo's files and unknown names stay.
        let leftover = UUID().uuidString.lowercased()
        let stagedLeftover = UUID().uuidString.lowercased()
        for name in ["\(leftover).stamped.jpg", MealPhotoFileStore.pendingPrefix + "\(stagedLeftover).stamped.jpg",
                     MealPhotoFileStore.recoveryPrefix + "\(other).stamped.jpg", "notes.stamped.jpg"]
        {
            try Data("x".utf8).write(to: root.appendingPathComponent(name))
        }
        try store.reconcile(retainedIDs: [other.uppercased()])
        XCTAssertEqual(try names(root), Set(otherFiles + ["notes.stamped.jpg"]))
        XCTAssertNotNil(try store.freshStampedFileURL(other, key: "k"))
        try assertBackup(root, other, stampedExcluded: true)
    }

    func testRestoreDropsAStagedStampedCopyWhenANewerOneExists() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let id = try storePhoto(store)
        XCTAssertEqual(store.ensureStamped(id, text: "12:34", key: "old").isReady, true)
        try store.stage(id)
        let pendingDisplay = root.appendingPathComponent(MealPhotoFileStore.pendingPrefix + "\(id).jpg")
        try FileManager.default.moveItem(at: pendingDisplay, to: root.appendingPathComponent("\(id).jpg"))
        XCTAssertEqual(store.ensureStamped(id, text: "09:10", key: "new").isReady, true)
        try FileManager.default.moveItem(at: root.appendingPathComponent("\(id).jpg"), to: pendingDisplay)
        try store.restore(id)
        XCTAssertNotNil(try store.freshStampedFileURL(id, key: "new"))
        XCTAssertEqual(try names(root), ["\(id).jpg", "\(id).thumb.jpg", "\(id).stamped.jpg"])
    }

    /// Store tests need a host that applies the same protection and backup checks as a device.
    private func makeStore() throws -> (MealPhotoFileStore, URL) {
        try XCTSkipUnless(MealPhotoStampFixtures.hostSupportsProtectedMealPhotoStore(), "HOST_MEAL_PHOTO_STORE state=unsupported")
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("meal-photo-stamp-\(UUID().uuidString)", isDirectory: true)
        return (MealPhotoFileStore(rootDirectory: root), root)
    }

    private func storePhoto(_ store: MealPhotoFileStore) throws -> String {
        let id = UUID().uuidString.lowercased()
        try store.store(display: MealPhotoStampFixtures.jpeg(width: 320, height: 240, white: 1), thumbnail: Data("thumb".utf8), id: id)
        return id
    }

    private func names(_ root: URL) throws -> Set<String> {
        try Set(FileManager.default.contentsOfDirectory(atPath: root.path))
    }

    private func assertBackup(_ root: URL, _ id: String, stampedExcluded: Bool, line: UInt = #line) throws {
        for (suffix, excluded) in [(".jpg", false), (".thumb.jpg", false), (".stamped.jpg", stampedExcluded)] {
            let url = URL(fileURLWithPath: root.appendingPathComponent(id + suffix).path)
            XCTAssertEqual(try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, excluded, suffix, line: line)
        }
    }
}

private extension MealPhotoStampOutcome {
    var isReady: Bool {
        if case .ready = self {
            return true
        }
        return false
    }
}
