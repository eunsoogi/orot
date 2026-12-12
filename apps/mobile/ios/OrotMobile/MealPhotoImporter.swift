import Foundation
import Photos
import PhotosUI
import React

/// Turns one picked or captured original into stored meal photo files and a bridge value.
///
/// The value carries only what the record layer needs: the new photo id, the content
/// hash, the stored size, and the raw capture-time fields. The TypeScript layer applies
/// the time rules and writes the database row; until that row exists, `reconcile`
/// treats the files as orphans and removes them. Failures become closed reason codes so
/// no path, file name, or image content reaches JavaScript.
struct MealPhotoImporter {
    enum Reason: String {
        case unsupported
        case tooLarge = "too_large"
        case protectionUnavailable = "protection_unavailable"
        case storageFull = "storage_full"
        case failed
    }

    let store: MealPhotoFileStore
    var makeIdentifier: () -> String = { UUID().uuidString.lowercased() }

    func importOriginal(_ original: Data) -> [String: Any] {
        do {
            let processed = try MealPhotoProcessor.process(original)
            let id = makeIdentifier()
            try store.store(display: processed.display, thumbnail: processed.thumbnail, id: id)
            return [
                "status": "stored",
                "id": id,
                "contentHash": processed.contentHash,
                "width": processed.width,
                "height": processed.height,
                "capturedLocalDateTime": processed.capturedLocalDateTime as Any? ?? NSNull(),
                "capturedOffsetMinutes": processed.capturedOffsetMinutes as Any? ?? NSNull(),
            ]
        } catch {
            return ["status": "failed", "reason": Self.reason(for: error).rawValue]
        }
    }

    static func reason(for error: Error) -> Reason {
        switch error {
        case MealPhotoProcessor.Failure.unsupportedImage:
            return .unsupported
        case MealPhotoProcessor.Failure.tooLarge:
            return .tooLarge
        case MealPhotoFileStoreFailure.fileProtectionUnavailable:
            return .protectionUnavailable
        default:
            let nsError = error as NSError
            if nsError.domain == NSCocoaErrorDomain, nsError.code == NSFileWriteOutOfSpaceError {
                return .storageFull
            }
            if nsError.domain == NSPOSIXErrorDomain, nsError.code == Int(ENOSPC) {
                return .storageFull
            }
            return .failed
        }
    }

    /// Bridge error code for file operations; callers show the matching state copy.
    static func errorCode(for error: Error) -> String {
        switch reason(for: error) {
        case .protectionUnavailable: "MEAL_PHOTO_PROTECTION_UNAVAILABLE"
        case .storageFull: "MEAL_PHOTO_STORAGE_FULL"
        default: error as? MealPhotoFileStoreFailure == .fileMissing ? "MEAL_PHOTO_MISSING" : "MEAL_PHOTO_FAILED"
        }
    }
}

/// Re-fetch every asset under the current Photos permission and local day.
/// Previewing does not create files. A changed asset must be reviewed again.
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
            let request = PHImageRequestOptions()
            request.isSynchronous = true
            request.isNetworkAccessAllowed = saveHash != nil
            request.version = .current
            PHImageManager.default().requestImageDataAndOrientation(for: asset, options: request) { data, _, _, _ in
                guard let data, data.count <= MealPhotoProcessor.maxSourceBytes else { resolve(nil); return }
                let hash = MealPhotoProcessor.contentHash(data)
                if let saveHash {
                    guard hash == saveHash else { resolve(nil); return }
                    resolve(MealPhotoImporter(store: self.store).importOriginal(data))
                } else {
                    guard let jpeg = try? MealPhotoProcessor.classificationThumbnail(data) else { resolve(nil); return }
                    resolve(["assetLocalId": identifier, "assetAt": ISO8601DateFormatter().string(from: date),
                             "contentHash": hash, "jpeg": jpeg.base64EncodedString()])
                }
            }
        }
    }
}
