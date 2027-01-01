import AVFoundation
import Foundation
import Photos
import React
import UIKit

/// System picker, camera and protected photo files; the bridge never receives originals or metadata.
@objc(MealPhotoModule)
public final class MealPhotoModule: RCTEventEmitter {
    let store = MealPhotoFileStore()
    let cardStamps = MealPhotoCardBatch()
    private let capture = MealPhotoCapture()
    private let albumRetries = MealAlbumRetrySelection()
    let work = DispatchQueue(label: "orot.meal-photo", qos: .userInitiated)
    let previewQueue = DispatchQueue(label: "orot.meal-photo.preview", qos: .userInitiated, attributes: .concurrent)
    private let visualSimilarityQueue = DispatchQueue(label: "orot.meal-photo.visual-similarity", qos: .utility)
    private let visualSimilaritySlot = DispatchSemaphore(value: 1)
    private let previewGenerationLock = NSLock()
    private var previewGeneration: UInt64 = 0

    func currentPreviewGeneration() -> UInt64 {
        previewGenerationLock.lock()
        defer { previewGenerationLock.unlock() }
        return previewGeneration
    }

    func advancePreviewGeneration() -> UInt64 {
        previewGenerationLock.lock()
        defer { previewGenerationLock.unlock() }
        previewGeneration &+= 1
        return previewGeneration
    }

    override public func supportedEvents() -> [String]! {
        ["MealPhotoCardStamp", "MealPhotoImportProgress"]
    }

    @objc override public static func requiresMainQueueSetup() -> Bool {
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
    @objc(pickPhotos:rejecter:)
    public func pickPhotos(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        present(reject: reject) { [weak self] capture, presenter in
            capture.pickPhotos(from: presenter, completion: Self.importCompletion(owner: self, retainFailures: true, resolve: resolve))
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

    /// Returns only distances for the requested local IDs. A busy bridge skips this optional ranking.
    @objc(matchMealPhotoExamples:examples:resolver:rejecter:)
    public func matchMealPhotoExamples(
        _ id: String,
        examples: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        guard !examples.isEmpty, examples.count <= MealPhotoVisualSimilarity.maxExamples,
              visualSimilaritySlot.wait(timeout: .now()) == .success
        else {
            resolve([])
            return
        }
        visualSimilarityQueue.async { [self] in
            defer { visualSimilaritySlot.signal() }
            resolve(MealPhotoVisualSimilarity.compare(query: id, examples: examples, store: store))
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
                // Each drawing leaves autoreleased image buffers, which must not add up over a large meal.
                switch autoreleasepool(invoking: { self.store.ensureStamped(id, text: text, key: key) }) {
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
            let affected = Set(ids.compactMap { try? self.store.normalizedIdentifier($0) })
            try MealPhotoCardDecodedImages.shared.mutateFiles(.touch(affected)) {
                try ids.forEach(self.store.discard)
            }
            return NSNull()
        }
    }

    /// Removes files that no database row owns, after an interrupted save or deletion.
    @objc(reconcilePhotoFiles:resolver:rejecter:)
    public func reconcilePhotoFiles(_ retainedIDs: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) {
            let retained = try Set(retainedIDs.map(self.store.normalizedIdentifier))
            try MealPhotoCardDecodedImages.shared.mutateFiles(.retain(retained)) {
                try self.store.reconcile(retainedIDs: retainedIDs)
            }
            return NSNull()
        }
    }

    /// Teardown cancels the request without importing bytes into a retired bridge's store.
    private static func importCompletion(owner: MealPhotoModule?, retainFailures: Bool = false, resolve: @escaping RCTPromiseResolveBlock) -> MealPhotoCapture.Completion {
        { [weak owner] originals in
            guard let owner else {
                resolve([Any]())
                return
            }
            let originals = originals ?? []
            let importer = MealPhotoImporter(store: owner.store)
            importer.importEach(
                originals,
                on: owner.work,
                isCurrent: { [weak owner] in owner != nil },
                onProgress: { [weak owner] done in
                    guard originals.count > 1 else { return }
                    owner?.sendEvent(withName: "MealPhotoImportProgress", body: ["done": done, "total": originals.count])
                },
                completion: { [weak owner] results in
                    guard let owner else {
                        importer.discard(results)
                        return resolve([Any]())
                    }
                    resolve(retainFailures ? owner.albumRetries.retainFailures(results, originals: originals) : results)
                },
            )
        }
    }

    @objc(retryPickedPhotos:resolver:rejecter:)
    public func retryPickedPhotos(_ ids: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        work.async { [weak self] in
            guard let self, let batch = albumRetries.begin(ids) else { resolve([Any]()); return }
            let importer = MealPhotoImporter(store: store)
            importer.importEach(
                batch.map(\.loader), on: work,
                isCurrent: { [weak self] in self?.albumRetries.current(batch) == true },
                onProgress: { [weak self] done in
                    guard batch.count > 1 else { return }
                    self?.sendEvent(withName: "MealPhotoImportProgress", body: ["done": done, "total": batch.count])
                },
                completion: { [weak self] results in
                    guard let self else {
                        importer.discard(results)
                        return resolve([Any]())
                    }
                    resolve(albumRetries.finish(batch, results: results))
                },
            )
        }
    }

    @objc(releasePickedPhotos:resolver:rejecter:)
    public func releasePickedPhotos(_ ids: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        work.async { [weak self] in
            self?.albumRetries.release(ids)
            resolve(NSNull())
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
