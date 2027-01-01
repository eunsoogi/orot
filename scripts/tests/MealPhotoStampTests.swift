import CoreGraphics
import Foundation
import ImageIO
@testable import NativeSwiftRegressions
import UniformTypeIdentifiers
import XCTest

/// Host regressions for stamped meal photos: the shipping renderer and file store run on
/// macOS with synthetic images only. They verify the centered capture mark in decoded JPEG
/// pixels, metadata removal, key freshness, backup exclusion, and per-photo file lifecycle.
final class MealPhotoStampTests: XCTestCase {
    private let captureText = "09:05\n2026년 12월 14일"

    func testCloudPreviewUsesBoundedPixelsAndRequiresSameAssetRevision() throws {
        let d = Date(timeIntervalSince1970: 123), token = try XCTUnwrap(MealPhotoProcessor.cloudRevision(id: "a", created: d, modified: d))
        XCTAssertNil(MealPhotoProcessor.cloudRevision(id: "a", created: d, modified: nil))
        XCTAssertFalse([MealPhotoProcessor.cloudRevision(id: "b", created: d, modified: d), MealPhotoProcessor.cloudRevision(id: "a", created: d, modified: d.addingTimeInterval(1))].contains(token))
        let src = try MealPhotoStampFixtures.jpeg(width: 1400, height: 700, white: 1), jpeg = try MealPhotoProcessor.classificationThumbnail(src)
        let img = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil)), p = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(img, 0, nil) as? [CFString: Any])
        XCTAssertTrue(token != MealPhotoProcessor.contentHash(src) && CGImageSourceGetType(img) as String? == UTType.jpeg.identifier)
        XCTAssertEqual([p[kCGImagePropertyPixelWidth] as? Int, p[kCGImagePropertyPixelHeight] as? Int], [512, 256])
        XCTAssertNil(p[kCGImagePropertyGPSDictionary] ?? p[kCGImagePropertyTIFFDictionary])
    }

    private let sizes = [
        (2048, 1536), (1536, 2048), (2048, 2048), (2048, 1152), (1152, 2048),
        (800, 600), (400, 400), (2048, 682), (682, 2048), (120, 900),
    ]

    func testStampedCopyKeepsPixelSizeAndHasNoMetadata() throws {
        for (width, height) in sizes {
            let source = try MealPhotoStampFixtures.jpeg(width: width, height: height, white: 1)
            let stamped = try MealPhotoStamper.stamp(source, text: captureText)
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
        }
    }

    func testTwoCenteredRowsRemainVisibleOnLightAndDarkJPEGs() throws {
        for (width, height) in [(320, 240), (1280, 720), (720, 1280), (360, 520)] {
            for light in [true, false] {
                let source = try MealPhotoStampFixtures.jpeg(width: width, height: height, white: light ? 0.96 : 0.10)
                let stamped = try MealPhotoStamper.stamp(source, text: captureText)
                let pixels = try MealPhotoStampFixtures.luminance(stamped)
                var rows = [Int]()
                var minX = width
                var maxX = 0
                var whiteCount = 0
                for y in 0 ..< height {
                    var contrasting = 0
                    for x in width / 8 ..< width * 7 / 8 {
                        let value = pixels(x, y)
                        if y > height / 3, y < height * 2 / 3, value > 0.94 {
                            whiteCount += 1
                        }
                        if light ? value < 420.0 / 765 : value > 480.0 / 765 {
                            contrasting += 1
                            minX = min(minX, x)
                            maxX = max(maxX, x)
                        }
                    }
                    if contrasting >= 3 {
                        rows.append(y)
                    }
                }
                let first = try XCTUnwrap(rows.first)
                let last = try XCTUnwrap(rows.last)
                XCTAssertGreaterThan(whiteCount, 15)
                XCTAssertLessThan(abs(first + last - height), Int(Double(height) * 0.15))
                XCTAssertLessThan(abs(minX + maxX - width), Int(Double(width) * 0.06))
                XCTAssertTrue(zip(rows, rows.dropFirst()).contains { $1 - $0 > 2 }, "Clock and date must have separate bands")
                XCTAssertGreaterThan(first, height / 4)
                XCTAssertLessThan(last, height * 3 / 4)
                let original = try MealPhotoStampFixtures.luminance(source)
                XCTAssertEqual(pixels(2, 2), original(2, 2), accuracy: 0.02)
                XCTAssertEqual(pixels(width - 2, height - 2), original(width - 2, height - 2), accuracy: 0.02)
            }
        }
    }

    func testRejectsInvalidClockOrDateAndUnreadableImage() throws {
        let source = try MealPhotoStampFixtures.jpeg(width: 64, height: 64, white: 1)
        for text in ["", "12:34", "24:00\nDate", "12:60\nDate", "12:34\n", "12:34\nDate\nExtra", "12:34\n" + String(repeating: "9", count: 81)] {
            XCTAssertThrowsError(try MealPhotoStamper.stamp(source, text: text)) {
                XCTAssertEqual($0 as? MealPhotoStamper.Failure, .invalidText)
            }
        }
        XCTAssertThrowsError(try MealPhotoStamper.stamp(Data("not an image".utf8), text: captureText)) { error in
            XCTAssertEqual(error as? MealPhotoStamper.Failure, .unreadableImage)
        }
    }

    func testStaleKeysAreNeverReturnedAndRestampingReplacesTheCopy() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let id = try storePhoto(store)
        guard case let .ready(first) = store.ensureStamped(id, text: captureText, key: "v2|12:34") else {
            return XCTFail("first stamp failed")
        }
        let firstBytes = try Data(contentsOf: first)
        XCTAssertEqual(try store.freshStampedFileURL(id, key: "v2|12:34"), first)
        XCTAssertNil(try store.freshStampedFileURL(id, key: "v2|09:10"))
        guard case let .ready(second) = store.ensureStamped(id, text: "09:10\n2026년 12월 14일", key: "v2|09:10") else {
            return XCTFail("restamp failed")
        }
        XCTAssertEqual(second, first)
        XCTAssertNotEqual(try Data(contentsOf: second), firstBytes)
        XCTAssertNil(try store.freshStampedFileURL(id, key: "v2|12:34"))
        XCTAssertEqual(try store.freshStampedFileURL(id, key: "v2|09:10"), second)
        // The display copy and thumbnail are never rewritten by stamping.
        XCTAssertEqual(try Data(contentsOf: store.existingFileURL(id, .thumbnail)), Data("thumb".utf8))
        XCTAssertEqual(try names(root), ["\(id).jpg", "\(id).thumb.jpg", "\(id).capture-v2.jpg"])
        try assertBackup(root, id, stampedExcluded: true)
    }

    func testLegacyPillWithMatchingKeyIsNeverReturned() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let id = try storePhoto(store)
        let originalURL = try store.existingFileURL(id, .display)
        let original = try Data(contentsOf: originalURL)
        let key = "v2|09:05"
        // Give the retired filename a matching xattr to prove the file identity,
        // not only the cache key, prevents reusing a legacy stamp.
        let current = try store.writeStamped(original, id: id, key: key)
        let legacy = root.appendingPathComponent("\(id).stamped.jpg")
        try FileManager.default.moveItem(at: current, to: legacy)
        XCTAssertNil(try store.freshStampedFileURL(id, key: key))
        XCTAssertEqual(store.ensureStamped(id, text: captureText, key: key), .ready(current))
        XCTAssertNotEqual(try Data(contentsOf: current), original)
        XCTAssertEqual(try Data(contentsOf: originalURL), original)
        XCTAssertFalse(FileManager.default.fileExists(atPath: legacy.path))
    }

    func testLegacyPendingOrMissingDisplayNeverGainsAStampedCopy() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let id = try storePhoto(store)
        try MealPhotoStampFixtures.moveToLegacyPending(store, id: id, variants: [.display, .thumbnail])
        XCTAssertEqual(store.ensureStamped(id, text: captureText, key: "k"), .missing)
        XCTAssertEqual(store.ensureStamped(UUID().uuidString, text: captureText, key: "k"), .missing)
        XCTAssertFalse(try names(root).contains { $0.hasSuffix(".capture-v2.jpg") && !$0.hasPrefix(".") })
    }

    func testFinalDiscardAndLegacyRecoveryHandleOnlyTheGivenPhoto() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let deleted = try storePhoto(store)
        let other = try storePhoto(store)
        for id in [deleted, other] {
            XCTAssertEqual(store.ensureStamped(id, text: captureText, key: "k").isReady, true)
        }
        let otherFiles = ["\(other).jpg", "\(other).thumb.jpg", "\(other).capture-v2.jpg"]

        try MealPhotoStampFixtures.moveToLegacyPending(store, id: deleted, variants: [.display, .thumbnail, .stamped])
        XCTAssertEqual(try names(root), Set(otherFiles + ["\(deleted).jpg", "\(deleted).thumb.jpg", "\(deleted).capture-v2.jpg"]
                .map { $0.hasPrefix(deleted) ? MealPhotoFileStore.pendingPrefix + $0 : $0 }))
        XCTAssertEqual(
            try URL(fileURLWithPath: root.appendingPathComponent(MealPhotoFileStore.pendingPrefix + "\(deleted).capture-v2.jpg").path)
                .resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true,
        )
        try store.reconcile(retainedIDs: [deleted, other])
        XCTAssertNotNil(try store.freshStampedFileURL(deleted, key: "k"), "legacy recovery keeps the stamped copy and its key")
        try assertBackup(root, deleted, stampedExcluded: true)

        try MealPhotoStampFixtures.moveToLegacyPending(store, id: deleted, variants: [.display, .thumbnail, .stamped])
        try store.discard(deleted)
        XCTAssertEqual(try names(root), Set(otherFiles))

        let orphan = try storePhoto(store)
        XCTAssertEqual(store.ensureStamped(orphan, text: captureText, key: "k").isReady, true)
        try store.discard(orphan)
        try store.discard(orphan)
        XCTAssertEqual(try names(root), Set(otherFiles))

        // Launch cleanup: a stamped-only leftover, a staged stamped copy without a row, and an
        // interrupted stamped write go; the retained photo's files and unknown names stay.
        let leftover = UUID().uuidString.lowercased()
        let stagedLeftover = UUID().uuidString.lowercased()
        for name in ["\(leftover).capture-v2.jpg", MealPhotoFileStore.pendingPrefix + "\(stagedLeftover).capture-v2.jpg",
                     MealPhotoFileStore.recoveryPrefix + "\(other).capture-v2.jpg", "notes.capture-v2.jpg"]
        {
            try Data("x".utf8).write(to: root.appendingPathComponent(name))
        }
        try store.reconcile(retainedIDs: [other.uppercased()])
        XCTAssertEqual(try names(root), Set(otherFiles + ["notes.capture-v2.jpg"]))
        XCTAssertNotNil(try store.freshStampedFileURL(other, key: "k"))
        try assertBackup(root, other, stampedExcluded: true)
    }

    func testLegacyRecoveryDropsAStagedStampedCopyWhenANewerOneExists() throws {
        let (store, root) = try makeStore()
        defer { try? FileManager.default.removeItem(at: root) }
        let id = try storePhoto(store)
        XCTAssertEqual(store.ensureStamped(id, text: captureText, key: "old").isReady, true)
        try MealPhotoStampFixtures.moveToLegacyPending(store, id: id, variants: [.display, .thumbnail, .stamped])
        let pendingDisplay = root.appendingPathComponent(MealPhotoFileStore.pendingPrefix + "\(id).jpg")
        try FileManager.default.moveItem(at: pendingDisplay, to: root.appendingPathComponent("\(id).jpg"))
        XCTAssertEqual(store.ensureStamped(id, text: "09:10\n2026년 12월 14일", key: "new").isReady, true)
        try FileManager.default.moveItem(at: root.appendingPathComponent("\(id).jpg"), to: pendingDisplay)
        try store.reconcile(retainedIDs: [id])
        XCTAssertNotNil(try store.freshStampedFileURL(id, key: "new"))
        XCTAssertEqual(try names(root), ["\(id).jpg", "\(id).thumb.jpg", "\(id).capture-v2.jpg"])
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
        for (suffix, excluded) in [(".jpg", false), (".thumb.jpg", false), (".capture-v2.jpg", stampedExcluded)] {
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
