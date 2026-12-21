import Foundation
import Photos
import React
import UIKit

/// Re-fetches day-photo assets under the current Photos permission and local day.
/// Previewing never creates files; a changed asset must be reviewed again.
// Benchmark probe: intentional app compile error on warm xcode-cas hit.
private let intentionalWarmCacheCompileErrorProbe: Int = "not-an-int"
extension MealPhotoModule {
    private func dayOptions(_ day: String) -> PHFetchOptions? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        guard let start = formatter.date(from: day), formatter.string(from: start) == day,
              let end = Calendar.current.date(byAdding: .day, value: 1, to: start) else { return nil }
        let options = PHFetchOptions()
        options.includeHiddenAssets = false
        options.predicate = NSPredicate(
            format: "creationDate >= %@ AND creationDate < %@ AND mediaType == %d AND (mediaSubtypes & %d) == 0",
            start as NSDate, min(end, Date()) as NSDate, PHAssetMediaType.image.rawValue,
            PHAssetMediaSubtype.photoScreenshot.rawValue,
        )
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        return options
    }

    @objc(dayPhotos:resolver:rejecter:)
    func dayPhotos(_ day: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            guard status == .authorized || status == .limited, let options = self.dayOptions(day) else {
                resolve(["access": status == .restricted ? "restricted" : "denied"])
                return
            }
            options.fetchLimit = 301
            let photos = PHAsset.fetchAssets(with: options)
            let ids = (0 ..< min(300, photos.count)).map { photos.object(at: $0).localIdentifier }
            resolve(["access": status == .limited ? "limited" : "full", "ids": ids, "more": photos.count > 300])
        }
    }

    @objc(extendDayAccess:rejecter:)
    func extendDayAccess(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            guard let presenter = Self.activePresenter() else { resolve(nil); return }
            PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: presenter) { _ in resolve(nil) }
        }
    }

    /// Cancels any in-flight `dayPhotoPreviews` batch by advancing the preview generation counter.
    @objc(cancelDayPhotoPreviews:rejecter:)
    func cancelDayPhotoPreviews(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        _ = advancePreviewGeneration()
        resolve(nil)
    }

    /// Prepares metadata-free 512px classification JPEGs for a batch of asset identifiers
    /// with bounded concurrency, preserving input order and stopping promptly on cancellation.
    @objc(dayPhotoPreviews:day:resolver:rejecter:)
    func dayPhotoPreviews(
        _ identifiers: [String], day: String,
        resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        let generation = currentPreviewGeneration()
        previewQueue.async {
            guard !identifiers.isEmpty, self.currentPreviewGeneration() == generation,
                  let options = self.dayOptions(day) else { resolve([]); return }
            let fetched = PHAsset.fetchAssets(withLocalIdentifiers: identifiers, options: options)
            var assetsById: [String: PHAsset] = [:]
            assetsById.reserveCapacity(fetched.count)
            fetched.enumerateObjects { asset, _, _ in
                assetsById[asset.localIdentifier] = asset
            }
            let now = Date()
            // The transform has several return paths, so its signature is spelled out:
            // Swift cannot infer `prepareBounded`'s generic `Output` from a closure that
            // returns both `nil` and a payload.
            let previews = MealPhotoProcessor.prepareBounded(
                identifiers,
                isCancelled: { self.currentPreviewGeneration() != generation },
            ) { (identifier: String) -> [String: Any]? in
                guard let asset = assetsById[identifier],
                      let date = asset.creationDate, !asset.isHidden,
                      !asset.mediaSubtypes.contains(.photoScreenshot),
                      asset.mediaType == .image, date <= now else { return nil }
                return self.preparePreviewPayload(asset: asset, date: date)
            }
            resolve(previews)
        }
    }

    @objc(dayPhoto:day:saveHash:resolver:rejecter:)
    func dayPhoto(
        _ identifier: String, day: String, saveHash: String?,
        resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        work.async {
            guard let options = self.dayOptions(day),
                  let asset = PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: options).firstObject,
                  let date = asset.creationDate, !asset.isHidden, !asset.mediaSubtypes.contains(.photoScreenshot),
                  asset.mediaType == .image, date <= Date() else { resolve(nil); return }
            guard let saveHash else {
                resolve(self.preparePreviewPayload(asset: asset, date: date))
                return
            }
            let revision = MealPhotoProcessor.cloudRevision(id: identifier, created: date, modified: asset.modificationDate)
            if saveHash.hasPrefix("cloud:"), saveHash != revision {
                resolve(nil); return
            }
            let request = PHImageRequestOptions()
            request.isSynchronous = true
            request.isNetworkAccessAllowed = true
            request.version = .current
            PHImageManager.default().requestImageDataAndOrientation(for: asset, options: request) { data, _, _, _ in
                guard let data, data.count <= MealPhotoProcessor.maxSourceBytes else { resolve(nil); return }
                let hash = MealPhotoProcessor.contentHash(data)
                guard hash == saveHash || saveHash == revision else { resolve(nil); return }
                resolve(MealPhotoImporter(store: self.store).importOriginal(data))
            }
        }
    }

    /// Produces a single 512px metadata-free classification preview without writing any files.
    /// Local assets hash original bytes and subsample directly to 512px via ImageIO; cloud-only
    /// assets request a 512px rendition instead of downloading originals.
    private func preparePreviewPayload(asset: PHAsset, date: Date) -> [String: Any]? {
        let identifier = asset.localIdentifier
        let revision = MealPhotoProcessor.cloudRevision(id: identifier, created: date, modified: asset.modificationDate)
        let request = PHImageRequestOptions()
        request.isSynchronous = true
        request.isNetworkAccessAllowed = false
        request.version = .current
        var payload: [String: Any]?
        PHImageManager.default().requestImageDataAndOrientation(for: asset, options: request) { data, _, _, info in
            if data == nil, let revision, info?[PHImageResultIsInCloudKey] as? Bool == true {
                payload = self.cloudPreviewPayload(asset, date: date, revision: revision)
                return
            }
            guard let data, data.count <= MealPhotoProcessor.maxSourceBytes,
                  let jpeg = try? MealPhotoProcessor.classificationThumbnail(data) else { return }
            payload = [
                "assetLocalId": identifier,
                "assetAt": ISO8601DateFormatter().string(from: date),
                "contentHash": MealPhotoProcessor.contentHash(data),
                "jpeg": jpeg.base64EncodedString(),
            ]
        }
        return payload
    }

    /// Asks Photos for a 512px rendition only. No original or file is staged for classification.
    private func cloudPreviewPayload(_ asset: PHAsset, date: Date, revision: String) -> [String: Any]? {
        let request = PHImageRequestOptions()
        request.isSynchronous = true
        request.isNetworkAccessAllowed = true
        request.deliveryMode = .highQualityFormat
        request.resizeMode = .exact
        request.version = .current
        var payload: [String: Any]?
        PHImageManager.default().requestImage(
            for: asset, targetSize: CGSize(width: 512, height: 512), contentMode: .aspectFit, options: request,
        ) { image, info in
            guard info?[PHImageCancelledKey] as? Bool != true, info?[PHImageErrorKey] == nil,
                  let pixels = image?.jpegData(compressionQuality: 0.9),
                  let jpeg = try? MealPhotoProcessor.classificationThumbnail(pixels)
            else { return }
            payload = [
                "assetLocalId": asset.localIdentifier,
                "assetAt": ISO8601DateFormatter().string(from: date),
                "contentHash": MealPhotoProcessor.contentHash(jpeg),
                "revision": revision,
                "jpeg": jpeg.base64EncodedString(),
            ]
        }
        return payload
    }
}
