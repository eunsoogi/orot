import Foundation
import React
import UIKit

extension MealPhotoModule {
    @objc(pickPhotos:resolver:rejecter:)
    public func pickPhotos(_ id: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        guard let operation = albumImports.begin(id) else { resolve([Any]()); return }
        present(reject: { [weak self] code, message, error in
            self?.albumImports.end(id)
            reject(code, message, error)
        }) { [weak self] capture, presenter in
            capture.pickPhotos(from: presenter) { [weak self] originals in
                guard let self, let originals, !originals.isEmpty else {
                    self?.albumImports.end(id)
                    return resolve([Any]())
                }
                // The system picker has dismissed; this event cannot wait behind the file queue.
                sendEvent(withName: "MealPhotoImportReady", body: ["operationId": id])
                importAlbum(originals, id: id, operation: operation, current: { [weak self] in self != nil }) { [weak self] results in
                    guard let self else { return resolve([Any]()) }
                    resolve(albumRetries.retainFailures(results, originals: originals))
                }
            }
        }
    }

    @objc(retryPickedPhotos:operation:resolver:rejecter:)
    public func retryPickedPhotos(_ ids: [String], operation id: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        guard let operation = albumImports.begin(id) else { resolve([Any]()); return }
        work.async { [weak self] in
            guard let self else { return resolve([Any]()) }
            guard let batch = albumRetries.begin(ids) else {
                albumImports.end(id)
                return resolve([Any]())
            }
            importAlbum(batch.map(\.loader), id: id, operation: operation, current: { [weak self] in
                self?.albumRetries.current(batch) == true
            }) { [weak self] results in
                guard let self else { return resolve([Any]()) }
                resolve(albumRetries.finish(batch, results: results))
            }
        }
    }

    @objc(cancelAlbumImport:resolver:rejecter:)
    public func cancelAlbumImport(_ id: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        albumImports.cancel(id)
        resolve(NSNull())
    }

    /// A cancelled add restores only its originating, still visible, accessible action.
    @objc(restoreAlbumImportFocus:)
    public func restoreAlbumImportFocus(_ identifier: String) {
        DispatchQueue.main.async {
            guard UIAccessibility.isVoiceOverRunning,
                  UIApplication.shared.applicationState == .active,
                  UIApplication.shared.isProtectedDataAvailable,
                  let view = WindowPresentationAnchor.strictlyVisibleView(identifier),
                  view.isAccessibilityElement, !view.accessibilityElementsHidden,
                  (view as? UIControl)?.isEnabled != false,
                  let window = view.window,
                  view.convert(view.bounds, to: window).intersects(window.bounds),
                  WindowPresentationAnchor.resolve(from: view)?.isCurrent == true
            else { return }
            UIAccessibility.post(notification: .layoutChanged, argument: view)
        }
    }

    @objc(releasePickedPhotos:resolver:rejecter:)
    public func releasePickedPhotos(_ ids: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        work.async { [weak self] in
            self?.albumRetries.release(ids)
            resolve(NSNull())
        }
    }

    private func importAlbum(
        _ originals: [MealPhotoOriginalLoader],
        id: String,
        operation: MealPhotoImportRun,
        current: @escaping () -> Bool,
        completion: @escaping ([[String: Any]]) -> Void,
    ) {
        let importer = MealPhotoImporter(store: store)
        let total = originals.count
        importer.importEach(originals, on: work, isCurrent: current, operation: operation, onProgress: { [weak self] done in
            self?.sendEvent(withName: "MealPhotoImportProgress", body: ["operationId": id, "done": done, "total": total])
        }) { [weak self] results in
            guard let self else {
                importer.discard(results)
                return completion([])
            }
            albumImports.end(id)
            completion(results)
        }
    }
}
