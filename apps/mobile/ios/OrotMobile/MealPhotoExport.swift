import Foundation
import React
import UIKit

/// Exports stamped meal photos through the shared iOS share sheet (`ProtectedExportShare`).
///
/// Each item carries the photo `id`, the stamp `text` and `key` (see `ensureStampedPhotos`),
/// and the export file `name`. Missing or stale stamped copies are drawn first; any photo that
/// cannot be stamped stops the whole export, so a photo without its time never leaves the app.
/// Photos whose display copy is gone are left out and counted. Resolves with
/// `{ status: "completed" | "cancelled", missing }`.
extension MealPhotoModule {
    @objc(exportStampedPhotos:anchor:resolver:rejecter:)
    func exportStampedPhotos(
        _ items: [[String: Any]],
        anchor: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        MealPhotoExportFiles.beginRequest()
        work.async {
            do {
                var sources: [(source: URL, name: String)] = []
                var captions: [URL: String] = [:]
                let heading = items.first?["heading"] as? String ?? ""
                var missing = 0
                for item in items {
                    guard let id = item["id"] as? String, let text = item["text"] as? String,
                          let key = item["key"] as? String, let name = item["name"] as? String
                    else { throw MealPhotoExportFailure.invalidName }
                    switch self.store.ensureStamped(id, text: text, key: key) {
                    case let .ready(url):
                        sources.append((url, name))
                        captions[url] = item["caption"] as? String ?? ""
                    case .missing: missing += 1
                    case let .failed(reason):
                        let code = reason == .storageFull ? "MEAL_PHOTO_STORAGE_FULL" : "MEAL_PHOTO_EXPORT_STAMP_FAILED"
                        reject(code, "A meal photo could not be stamped for export.", nil)
                        return
                    }
                    try MealPhotoExportFiles.throwIfCancelled()
                }
                guard !sources.isEmpty else {
                    reject("MEAL_PHOTO_MISSING", "No meal photo file is available to export.", nil)
                    return
                }
                let collage = !heading.isEmpty
                if collage {
                    let days = Set(sources.map { String($0.name.prefix(18)) })
                    guard days.count == 1, (2 ... 9).contains(sources.count), missing == 0 else {
                        throw MealPhotoExportFailure.invalidName
                    }
                }
                let output = collage ? [sources[0]] : sources
                let copy = try MealPhotoExportFiles.copy(output) { url in
                    try MealPhotoExportFiles.throwIfCancelled()
                    if !collage, captions[url]?.isEmpty != false {
                        return try Data(contentsOf: url)
                    }
                    return try Self.compose(collage ? sources.map(\.source) : [url], captions, heading)
                }
                do {
                    try MealPhotoExportFiles.throwIfCancelled()
                } catch {
                    try? MealPhotoExportFiles.finish(copy.directory)
                    throw error
                }
                ProtectedExportShare.present(
                    ProtectedExportShareRequest(
                        files: copy.files,
                        errorPrefix: "MEAL_PHOTO_EXPORT",
                        anchorIdentifier: anchor,
                        simulateCancellationAfterPresentation: false,
                        // A failed removal frees the slot and the next export sweeps the folder, so
                        // the sheet's own result still settles the export (#3315).
                        cleanup: {
                            try? MealPhotoExportFiles.finish(copy.directory)
                            return true
                        },
                    ),
                    resolve: { status in resolve(["status": (status as? String) ?? "cancelled", "missing": missing]) },
                    reject: reject,
                )
            } catch let failure as MealPhotoExportFailure {
                reject(Self.exportCode(failure), "The meal photos could not be prepared for export.", nil)
            } catch {
                reject(MealPhotoImporter.errorCode(for: error), "The meal photos could not be prepared for export.", nil)
            }
        }
    }

    /// Stops an export that is still preparing; an open share sheet is left to the user.
    @objc(cancelStampedPhotoExport:rejecter:)
    func cancelStampedPhotoExport(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        MealPhotoExportFiles.cancel()
        resolve(NSNull())
    }

    private static func exportCode(_ failure: MealPhotoExportFailure) -> String {
        switch failure {
        case .busy: "MEAL_PHOTO_EXPORT_BUSY"
        case .cancelled: "MEAL_PHOTO_EXPORT_CANCELLED"
        case .cleanupFailed: "MEAL_PHOTO_EXPORT_CLEANUP_FAILED"
        case .backupExclusionNotApplied, .invalidName: "MEAL_PHOTO_FAILED"
        }
    }
}

extension MealPhotoModule {
    /// Aspect-fit stamped pixels so that no crop can remove a time. Each caption
    /// has dedicated space below the image. No source metadata is copied.
    private static func compose(_ files: [URL], _ captions: [URL: String], _ heading: String) throws -> Data {
        let collage = files.count > 1
        let columns = collage ? (files.count > 4 ? 3 : 2) : 1
        let rows = (files.count + columns - 1) / columns
        let format = UIGraphicsImageRendererFormat()
        format.opaque = true
        format.scale = 1
        let width: CGFloat = 2048
        let height: CGFloat = 2560
        let header: CGFloat = collage ? 128 : 0
        let cellWidth = width / CGFloat(columns)
        let cellHeight = (height - header) / CGFloat(rows)
        let font: CGFloat = columns == 3 ? 30 : 42
        var failed = false
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format)
        let data = renderer.jpegData(withCompressionQuality: 0.9) { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            let style = NSMutableParagraphStyle()
            style.alignment = .center
            style.lineBreakMode = .byTruncatingTail
            func line(_ text: String, _ rect: CGRect, _ size: CGFloat) {
                (text as NSString).draw(in: rect, withAttributes: [
                    .font: UIFont.systemFont(ofSize: size, weight: .medium),
                    .foregroundColor: UIColor.black, .paragraphStyle: style,
                ])
            }
            if collage {
                line(heading, CGRect(x: 0, y: 24, width: width, height: 94), 64)
            }
            for (index, url) in files.enumerated() {
                autoreleasepool {
                    guard let image = UIImage(contentsOfFile: url.path), image.size.width > 0, image.size.height > 0 else {
                        failed = true
                        return
                    }
                    let lines = (captions[url] ?? "").split(separator: "\n")
                    let x = CGFloat(index % columns) * cellWidth
                    let y = header + CGFloat(index / columns) * cellHeight
                    let lineHeight = font * 1.45
                    let room = cellHeight - CGFloat(lines.count) * lineHeight - 40
                    let scale = min((cellWidth - 32) / image.size.width, room / image.size.height)
                    let w = image.size.width * scale
                    let h = image.size.height * scale
                    let top = y + 16 + (room - h) / 2
                    image.draw(in: CGRect(x: x + (cellWidth - w) / 2, y: top, width: w, height: h))
                    for (offset, text) in lines.enumerated() {
                        let baseline = top + h + 8 + CGFloat(offset) * lineHeight
                        line(String(text), CGRect(x: x + 12, y: baseline, width: cellWidth - 24, height: lineHeight), font)
                    }
                }
            }
        }
        guard !failed, !data.isEmpty else { throw MealPhotoExportFailure.invalidName }
        return data
    }
}
