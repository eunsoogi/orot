import Foundation
import React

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
                var missing = 0
                for item in items {
                    guard let id = item["id"] as? String, let text = item["text"] as? String,
                          let key = item["key"] as? String, let name = item["name"] as? String
                    else { throw MealPhotoExportFailure.invalidName }
                    switch self.store.ensureStamped(id, text: text, key: key) {
                    case let .ready(url): sources.append((url, name))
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
                let copy = try MealPhotoExportFiles.copy(sources)
                do {
                    try MealPhotoExportFiles.throwIfCancelled()
                } catch {
                    try? MealPhotoExportFiles.folder.finish(copy.directory)
                    throw error
                }
                ProtectedExportShare.present(
                    ProtectedExportShareRequest(
                        files: copy.files,
                        errorPrefix: "MEAL_PHOTO_EXPORT",
                        anchorIdentifier: anchor,
                        simulateCancellationAfterPresentation: false,
                        cleanup: {
                            do {
                                try MealPhotoExportFiles.folder.finish(copy.directory)
                                return true
                            } catch {
                                reject("MEAL_PHOTO_EXPORT_CLEANUP_FAILED", "The temporary export could not be removed.", nil)
                                return false
                            }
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
