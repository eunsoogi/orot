import AVFoundation
import Foundation
import Photos
import React
import UIKit

/// Bridge for meal photos: system picker, in-app camera, and the protected photo files.
///
/// JavaScript receives photo ids, content hashes, sizes, and capture-time fields, plus
/// file URLs only for displaying stored copies. It never receives originals or metadata.
@objc(MealPhotoModule)
public final class MealPhotoModule: NSObject {
    let store = MealPhotoFileStore()
    private let capture = MealPhotoCapture()
    let work = DispatchQueue(label: "orot.meal-photo", qos: .userInitiated)

    @objc public static func requiresMainQueueSetup() -> Bool {
        false
    }

    @objc(cameraStatus:rejecter:)
    public func cameraStatus(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            resolve(MealPhotoCapture.cameraAvailable ? MealPhotoCapture.cameraAuthorization() : "unavailable")
        }
    }

    @objc(requestCameraAccess:rejecter:)
    public func requestCameraAccess(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        AVCaptureDevice.requestAccess(for: .video) { granted in resolve(granted) }
    }

    /// Resolves with one result per selected photo, or an empty list when cancelled.
    @objc(pickPhotos:resolver:rejecter:)
    public func pickPhotos(
        _ limit: NSNumber,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        present(reject: reject) { [weak self] capture, presenter in
            capture.pickPhotos(from: presenter, limit: limit.intValue, completion: Self.importCompletion(owner: self, resolve: resolve))
        }
    }

    /// Resolves with one result for the shot, or an empty list when cancelled.
    @objc(capturePhoto:rejecter:)
    public func capturePhoto(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        present(reject: reject) { [weak self] capture, presenter in
            capture.capturePhoto(from: presenter, completion: Self.importCompletion(owner: self, resolve: resolve))
        }
    }

    /// File URLs of stored copies for display; ids whose files are missing are left out.
    @objc(photoFiles:resolver:rejecter:)
    public func photoFiles(
        _ ids: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve, reject) {
            var files: [String: Any] = [:]
            for id in ids {
                guard let display = try? self.store.existingFileURL(id, .display),
                      let thumbnail = try? self.store.existingFileURL(id, .thumbnail) else { continue }
                files[id] = ["display": display.absoluteString, "thumbnail": thumbnail.absoluteString]
            }
            return files
        }
    }

    /// Makes sure each photo has a stamped copy drawn for its key and resolves, per id,
    /// `ready` with the stamped file URL, `missing` when the display copy is absent, or
    /// `failed` with a closed reason. Each request carries `id`, the formatted `text`, and the
    /// opaque `key` naming the meal time, offset, language, and format version that were drawn.
    @objc(ensureStampedPhotos:resolver:rejecter:)
    public func ensureStampedPhotos(
        _ requests: [[String: Any]],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve, reject) {
            var results: [String: Any] = [:]
            for request in requests {
                guard let id = request["id"] as? String, let text = request["text"] as? String,
                      let key = request["key"] as? String else { throw MealPhotoFileStoreFailure.invalidIdentifier }
                switch self.store.ensureStamped(id, text: text, key: key) {
                case let .ready(url): results[id] = ["status": "ready", "stamped": url.absoluteString]
                case .missing: results[id] = ["status": "missing"]
                case let .failed(reason): results[id] = ["status": "failed", "reason": reason.rawValue]
                }
            }
            return results
        }
    }

    @objc(discardPhotos:resolver:rejecter:)
    public func discardPhotos(
        _ ids: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        perform(resolve, reject) {
            for id in ids {
                try self.store.discard(id)
            }
            return NSNull()
        }
    }

    @objc(stagePhotoDeletion:resolver:rejecter:)
    public func stagePhotoDeletion(_ ids: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) {
            for id in ids {
                try self.store.stage(id)
            }
            return NSNull()
        }
    }

    @objc(restorePhotoDeletion:resolver:rejecter:)
    public func restorePhotoDeletion(_ ids: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) {
            for id in ids {
                try self.store.restore(id)
            }
            return NSNull()
        }
    }

    @objc(commitPhotoDeletion:resolver:rejecter:)
    public func commitPhotoDeletion(_ ids: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) {
            for id in ids {
                try self.store.commit(id)
            }
            return NSNull()
        }
    }

    /// Removes files that no database row owns, after an interrupted save or deletion.
    @objc(reconcilePhotoFiles:resolver:rejecter:)
    public func reconcilePhotoFiles(_ retainedIDs: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) {
            try self.store.reconcile(retainedIDs: retainedIDs)
            return NSNull()
        }
    }

    /// Teardown cancels the request without importing bytes into a retired bridge's store.
    private static func importCompletion(owner: MealPhotoModule?, resolve: @escaping RCTPromiseResolveBlock) -> MealPhotoCapture.Completion {
        { [weak owner] originals in
            guard let owner else {
                resolve([Any]())
                return
            }
            owner.importAll(originals, resolve: resolve)
        }
    }

    private func importAll(_ originals: [Data]?, resolve: @escaping RCTPromiseResolveBlock) {
        work.async {
            let importer = MealPhotoImporter(store: self.store)
            resolve((originals ?? []).map(importer.importOriginal))
        }
    }

    private func present(reject: @escaping RCTPromiseRejectBlock, _ start: @escaping (MealPhotoCapture, UIViewController) -> Void) {
        DispatchQueue.main.async {
            guard !self.capture.isActive, let presenter = Self.activePresenter() else {
                reject("MEAL_PHOTO_UNAVAILABLE", "The photo picker is unavailable.", nil)
                return
            }
            start(self.capture, presenter)
        }
    }

    private func perform(_ resolve: @escaping RCTPromiseResolveBlock, _ reject: @escaping RCTPromiseRejectBlock, _ operation: @escaping () throws -> Any) {
        work.async {
            do {
                try resolve(operation())
            } catch {
                reject(MealPhotoImporter.errorCode(for: error), "The meal photo operation failed.", nil)
            }
        }
    }

    static func activePresenter() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        var presenter = scene?.windows.first(where: \.isKeyWindow)?.rootViewController
        while let next = presenter?.presentedViewController {
            presenter = next
        }
        return presenter
    }
}

extension MealPhotoModule {
    /// Ask Photos for a small rendition only. No original or file is staged for classification.
    func resolveCloudPreview(_ asset: PHAsset, date: Date, revision: String, resolve: @escaping RCTPromiseResolveBlock) {
        let request = PHImageRequestOptions()
        request.isSynchronous = true
        request.isNetworkAccessAllowed = true
        request.deliveryMode = .highQualityFormat
        request.resizeMode = .exact
        request.version = .current
        PHImageManager.default().requestImage(
            for: asset, targetSize: CGSize(width: 512, height: 512), contentMode: .aspectFit, options: request,
        ) { image, info in
            guard info?[PHImageCancelledKey] as? Bool != true, info?[PHImageErrorKey] == nil,
                  let pixels = image?.jpegData(compressionQuality: 0.9),
                  let jpeg = try? MealPhotoProcessor.classificationThumbnail(pixels)
            else { resolve(nil); return }
            resolve(["assetLocalId": asset.localIdentifier, "assetAt": ISO8601DateFormatter().string(from: date),
                     "contentHash": MealPhotoProcessor.contentHash(jpeg), "revision": revision,
                     "jpeg": jpeg.base64EncodedString()])
        }
    }
}
