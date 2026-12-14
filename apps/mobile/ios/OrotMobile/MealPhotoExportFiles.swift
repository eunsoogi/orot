import CoreGraphics
import CoreText
import Foundation
import ImageIO

enum MealPhotoExportFailure: Error, Equatable {
    case busy
    case backupExclusionNotApplied
    case cleanupFailed
    case invalidName
    case cancelled
}

/// Temporary copies of stamped meal photos for one share sheet.
///
/// The folder rules are the recording export's (`ProtectedExportFolder`): one active export,
/// protected copies excluded from device backup, and a sweep after a process restart. Each copy
/// is written from the stamped file's bytes under its export name, so the stamp record kept as
/// an extended attribute never leaves the app. Names come from JavaScript and must match
/// `orot-meal-YYYYMMDD-HHMM-N.jpg`, which also keeps them inside the export directory.
enum MealPhotoExportFiles {
    static let folder = ProtectedExportFolder(
        name: "OrotMealPhotoExports",
        failures: ProtectedExportFolderFailures(
            busy: MealPhotoExportFailure.busy,
            backupExclusionNotApplied: MealPhotoExportFailure.backupExclusionNotApplied,
            cleanupFailed: MealPhotoExportFailure.cleanupFailed,
        ),
    )
    private static let lock = NSLock()
    private static var current: Request?

    /// Request state is read and written only under the enclosing lock.
    final class Request: @unchecked Sendable {
        fileprivate var cancelled = false
        fileprivate init() {}
    }

    static func isExportName(_ name: String) -> Bool {
        name.range(of: #"^orot-meal-[0-9]{8}-[0-9]{4}-[0-9]{1,3}\.jpg$"#, options: .regularExpression) != nil
    }

    /// Copies each source under its name into a new export directory, or leaves nothing behind.
    static func copy(
        _ sources: [(source: URL, name: String)],
        request: Request? = nil,
        render: (URL) throws -> Data = { try Data(contentsOf: $0) },
    ) throws -> (directory: URL, files: [URL]) {
        let names = sources.map(\.name)
        guard !sources.isEmpty, Set(names).count == names.count, names.allSatisfy(isExportName) else {
            throw MealPhotoExportFailure.invalidName
        }
        let directory = try folder.begin()
        return try withCopyFailureCleanup(directory) {
            var files: [URL] = []
            for (source, name) in sources {
                if let request {
                    try throwIfCancelled(request)
                }
                let target = directory.appendingPathComponent(name, isDirectory: false)
                try render(source).write(to: target, options: [.atomic, .completeFileProtection])
                try folder.protect(target)
                files.append(target)
            }
            if let request {
                try throwIfCancelled(request)
            }
            return (directory, files)
        }
    }

    /// Roll back a failed copy without replacing the error reported by that operation.
    static func withCopyFailureCleanup<T>(_ directory: URL, operation: () throws -> T) throws -> T {
        do {
            return try operation()
        } catch let copyError {
            do {
                try finish(directory)
            } catch {
                // Finish already abandoned the directory. Do not log errors that can contain private paths.
                NSLog("Meal photo export cleanup failed; the next export will retry removal.")
            }
            throw copyError
        }
    }

    /// Removes an export directory. When that fails the slot is freed anyway and the next export
    /// sweeps the folder, so one failed cleanup cannot block every later export until a restart.
    static func finish(_ directory: URL) throws {
        do {
            try folder.finish(directory)
        } catch {
            folder.abandon(directory)
            throw error
        }
    }

    /// Preserve the share sheet's outcome when removal fails. Finish releases the
    /// slot, and the next export sweeps any directory still on disk.
    static func finishAfterPresentation(_ directory: URL) -> Bool {
        try? finish(directory)
        return true
    }

    /// Bind all asynchronous phases to one request; a later request cannot revive an earlier one.
    @discardableResult
    static func beginRequest() -> Request {
        lock.lock()
        defer { lock.unlock() }
        let request = Request()
        current = request
        return request
    }

    static func cancel() {
        lock.lock()
        current?.cancelled = true
        lock.unlock()
    }

    static func isCurrent(_ request: Request) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return current === request && !request.cancelled
    }

    static func throwIfCancelled(_ request: Request) throws {
        guard isCurrent(request) else { throw MealPhotoExportFailure.cancelled }
    }
}

extension MealPhotoExportFiles {
    /// Preview is a downsample of the actual JPEG. Never share a different render after an edit.
    static func preview(_ jpeg: Data) throws -> [String: String] {
        try ["digest": MealPhotoProcessor.contentHash(jpeg),
             "jpeg": MealPhotoProcessor.classificationThumbnail(jpeg).base64EncodedString()]
    }

    static func verified(_ jpeg: Data, digest: String?) throws -> Data {
        guard MealPhotoProcessor.contentHash(jpeg) == digest else { throw MealPhotoExportFailure.invalidName }
        return jpeg
    }

    /// Fit the entire stamped photo above its captions. All geometry is in output pixels.
    static func compose(_ files: [URL], _ captions: [URL: String], _ heading: String) throws -> Data {
        guard let first = files.first, files.count <= 9 else { throw MealPhotoExportFailure.invalidName }
        let collage = files.count > 1
        if !collage, captions[first]?.isEmpty != false {
            return try Data(contentsOf: first)
        }
        let columns = collage ? (files.count > 4 ? 3 : 2) : 1
        let rows = (files.count + columns - 1) / columns
        let width: CGFloat = 2048
        let height: CGFloat = 2560
        let header: CGFloat = collage ? 128 : 0
        let cellWidth = width / CGFloat(columns)
        let cellHeight = (height - header) / CGFloat(rows)
        let font: CGFloat = columns == 3 ? 30 : 42
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: Int(width), height: Int(height), bitsPerComponent: 8,
                                      bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw MealPhotoStamper.Failure.renderFailed }
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.setFillColor(gray: 0, alpha: 1)
        func line(_ text: String, _ rect: CGRect, _ size: CGFloat) {
            let attributes: [NSAttributedString.Key: Any] = [
                NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateUIFontForLanguage(.system, size, nil) as Any,
                NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true,
            ]
            func make(_ value: String) -> CTLine {
                CTLineCreateWithAttributedString(NSAttributedString(string: value, attributes: attributes))
            }
            let original = make(text)
            let fitted = CTLineCreateTruncatedLine(original, Double(rect.width), .end, make("…")) ?? original
            context.textMatrix = .identity
            context.textPosition = CGPoint(x: rect.minX + CGFloat(CTLineGetPenOffsetForFlush(fitted, 0.5, Double(rect.width))),
                                           y: height - rect.midY - size * 0.35)
            CTLineDraw(fitted, context)
        }
        if collage {
            line(heading, CGRect(x: 0, y: 24, width: width, height: 94), 64)
        }
        for (index, url) in files.enumerated() {
            try autoreleasepool {
                guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw MealPhotoExportFailure.invalidName }
                let lines = (captions[url] ?? "").split(separator: "\n")
                let x = CGFloat(index % columns) * cellWidth
                let y = header + CGFloat(index / columns) * cellHeight
                let lineHeight = font * 1.45
                let room = cellHeight - CGFloat(lines.count) * lineHeight - 40
                guard room > 0 else { throw MealPhotoExportFailure.invalidName }
                let scale = min((cellWidth - 32) / CGFloat(image.width), room / CGFloat(image.height))
                let w = CGFloat(image.width) * scale
                let h = CGFloat(image.height) * scale
                let top = y + 16 + (room - h) / 2
                context.draw(image, in: CGRect(x: x + (cellWidth - w) / 2, y: height - top - h, width: w, height: h))
                for (offset, text) in lines.enumerated() {
                    let baseline = top + h + 8 + CGFloat(offset) * lineHeight
                    line(String(text), CGRect(x: x + 12, y: baseline, width: cellWidth - 24, height: lineHeight), font)
                }
            }
        }
        return try MealPhotoStamper.jpeg(context, quality: 0.9)
    }
}
