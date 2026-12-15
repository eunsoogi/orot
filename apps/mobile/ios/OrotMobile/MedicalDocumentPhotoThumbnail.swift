import Darwin
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Only the thumbnail enters presentation. Neither native file identity nor
/// original bytes belong to the result or any persistent thumbnail cache.
enum MedicalDocumentPhotoThumbnail {
    static let maximumSide = 240
    static let maximumBytes = 96 * 1024
    private static let maximumInputBytes = 32 * 1024 * 1024
    private static let maximumSourcePixels = 50_000_000

    struct Result: Sendable {
        let jpeg: Data
        let width: Int
        let height: Int
        let file: MedicalDocumentThumbnailFileHold
        var fitsPage = false
    }

    /// Worker-safe, read-only policy check for an existing protected compartment/file.
    static func hasDeviceProtection(_ url: URL) -> Bool {
        do {
            let values = try url.resourceValues(forKeys: [.isExcludedFromBackupKey, .fileProtectionKey])
            let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
            let isComplete = if let raw = attributes[.protectionKey] {
                (raw as? FileProtectionType) == .complete && (values.fileProtection == nil || values.fileProtection == .complete)
            } else {
                values.fileProtection == .complete
            }
            return isComplete && values.isExcludedFromBackup == true
        } catch {
            return false
        }
    }

    static func decode(
        root: URL,
        sourceID: String,
        expectedHash: String,
        current: () -> Bool,
        protected: (URL) -> Bool = hasDeviceProtection,
    ) -> Result? {
        readOriginal(root: root, sourceID: sourceID, expectedHash: expectedHash, current: current, protected: protected) {
            bytes, fileExtension, hold in
            switch fileExtension {
            case "pdf", "txt":
                guard let image = MedicalDocumentFileRaster.thumbnail(bytes, fileExtension: fileExtension, side: maximumSide)
                else { return nil }
                guard var rendered = encode(image, file: hold) else { return nil }
                rendered.fitsPage = true
                return rendered
            default:
                return resize(bytes, fileExtension: fileExtension, file: hold)
            }
        }
    }

    /// Use one protected file-incarnation gate for raster and full viewer.
    /// Both conversions stay native; no path or original bytes cross React.
    static func readOriginal<Value>(
        root: URL,
        sourceID: String,
        expectedHash: String,
        current: () -> Bool,
        protected: (URL) -> Bool = hasDeviceProtection,
        consume: (Data, String, MedicalDocumentThumbnailFileHold) -> Value?,
    ) -> Value? {
        let hash = expectedHash.utf8
        guard hash.count == 71, expectedHash.hasPrefix("sha256:"),
              hash.dropFirst(7).allSatisfy({ (48 ... 57).contains($0) || (97 ... 102).contains($0) }),
              current(), protected(root),
              let rootStamp = stamp(root, type: S_IFDIR),
              let path = original(root: root, sourceID: sourceID), protected(path),
              let before = stamp(path, type: S_IFREG),
              before.st_nlink == 1, before.st_size > 0, before.st_size <= maximumInputBytes
        else { return nil }
        let directory = open(root.path, O_EVTONLY | O_DIRECTORY | O_NOFOLLOW)
        guard directory >= 0 else { return nil }
        defer { _ = close(directory) }
        var openedRoot = stat()
        guard fstat(directory, &openedRoot) == 0, sameFile(rootStamp, openedRoot, directory: true), current()
        else { return nil }
        let fd = open(path.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        var opened = stat()
        guard fstat(fd, &opened) == 0, sameFile(before, opened), current() else { return nil }
        let exact = opened
        guard let hold = MedicalDocumentThumbnailFileHold(descriptor: fd, parent: directory, verify: {
            guard let finalPath = original(root: root, sourceID: sourceID), finalPath == path,
                  let finalFile = stamp(path, type: S_IFREG), sameFile(exact, finalFile),
                  let finalRoot = stamp(root, type: S_IFDIR)
            else { return false }
            return sameFile(rootStamp, finalRoot, directory: true)
        }), current(), let bytes = try? file.read(upToCount: maximumInputBytes + 1), bytes.count == opened.st_size,
        MedicalDocumentFileStore.contentHash(bytes) == expectedHash, current(),
        let value = consume(bytes, path.pathExtension, hold),
        protected(root), protected(path), hold.current(), current()
        else { return nil }
        return value
    }

    private static func original(root: URL, sourceID: String) -> URL? {
        guard UUID(uuidString: sourceID)?.uuidString.lowercased() == sourceID else { return nil }
        var match: URL?
        for ext in MedicalDocumentFileStore.supportedExtensions {
            let url = root.appendingPathComponent("\(sourceID).\(ext)")
            var info = stat()
            if lstat(url.path, &info) != 0 {
                guard errno == ENOENT else { return nil }
                continue
            }
            guard match == nil, (info.st_mode & S_IFMT) == S_IFREG
            else { return nil }
            match = url
        }
        return match
    }

    private static func stamp(_ url: URL, type: mode_t) -> stat? {
        var result = stat()
        guard lstat(url.path, &result) == 0, (result.st_mode & S_IFMT) == type else { return nil }
        return result
    }

    private static func sameFile(_ a: stat, _ b: stat, directory: Bool = false) -> Bool {
        guard a.st_dev == b.st_dev, a.st_ino == b.st_ino, a.st_mode == b.st_mode else { return false }
        return directory || (a.st_nlink == b.st_nlink && a.st_size == b.st_size &&
            a.st_ctimespec.tv_sec == b.st_ctimespec.tv_sec && a.st_ctimespec.tv_nsec == b.st_ctimespec.tv_nsec &&
            a.st_mtimespec.tv_sec == b.st_mtimespec.tv_sec && a.st_mtimespec.tv_nsec == b.st_mtimespec.tv_nsec)
    }

    private static func resize(_ bytes: Data, fileExtension: String, file: MedicalDocumentThumbnailFileHold) -> Result? {
        guard let source = CGImageSourceCreateWithData(bytes as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let type = CGImageSourceGetType(source) as String?,
              validType(type, fileExtension: fileExtension),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              width > 0, height > 0, width <= maximumSourcePixels / height,
              let scaled = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceShouldCacheImmediately: true,
                  kCGImageSourceThumbnailMaxPixelSize: maximumSide,
              ] as CFDictionary),
              (1 ... maximumSide).contains(scaled.width), (1 ... maximumSide).contains(scaled.height)
        else { return nil }
        return encode(scaled, file: file)
    }

    private static func encode(_ scaled: CGImage, file: MedicalDocumentThumbnailFileHold) -> Result? {
        let output = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(dest, scaled, [kCGImageDestinationLossyCompressionQuality: 0.72] as CFDictionary)
        guard CGImageDestinationFinalize(dest), (1 ... maximumBytes).contains(output.length) else { return nil }
        return Result(jpeg: output as Data, width: scaled.width, height: scaled.height, file: file)
    }

    private static func validType(_ value: String, fileExtension: String) -> Bool {
        switch fileExtension {
        case "jpg": value == UTType.jpeg.identifier
        case "png": value == UTType.png.identifier
        case "heic": value == UTType.heic.identifier || value == UTType.heif.identifier
        default: false
        }
    }
}
