import Foundation
import React

/// Prepares meal photos for the AI menu lookup, after the person agreed to send them.
///
/// Only the clean stored copy `<id>.jpg` (`MealPhotoFileStore.Variant.display`) is read.
/// The time-stamped export copy is never a source, so a stamped time cannot leave the
/// device. Each copy is re-encoded by `ConversationPhotoNormalizer` (long edge 1440px,
/// at most 2MB, no metadata) and returned as base64 for one request; nothing is written
/// or cached, and ids, paths and pixels are never logged.
@objc(MealMenuRecognitionPhotoModule)
public final class MealMenuRecognitionPhotoModule: NSObject {
    static let maximumPhotos = 3
    static let maximumTotalBytes = 4 * 1024 * 1024
    private let store = MealPhotoFileStore()
    private let work = DispatchQueue(label: "orot.meal-menu-recognition-photo", qos: .userInitiated)

    @objc public static func requiresMainQueueSetup() -> Bool {
        false
    }

    /// Returns normalized JPEGs for the given photo ids, in order, while the total stays
    /// within one request's bound. A missing or unreadable photo rejects the whole call.
    @objc(cleanRecognitionPhotos:resolver:rejecter:)
    public func cleanRecognitionPhotos(
        _ ids: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock,
    ) {
        work.async {
            do {
                try resolve(Self.cleanPhotos(ids, store: self.store))
            } catch {
                reject("MEAL_MENU_PHOTO_UNAVAILABLE", "The meal photo could not be prepared.", nil)
            }
        }
    }

    static func cleanPhotos(_ ids: [String], store: MealPhotoFileStore) throws -> [String] {
        guard (1 ... maximumPhotos).contains(ids.count) else { throw MealPhotoFileStoreFailure.invalidIdentifier }
        var photos: [String] = []
        var total = 0
        for id in ids {
            let clean = try store.existingFileURL(id, .display)
            let jpeg = try ConversationPhotoNormalizer.normalize(pickerURL: clean)
            total += jpeg.count
            if total > maximumTotalBytes {
                break
            }
            photos.append(jpeg.base64EncodedString())
        }
        guard !photos.isEmpty else { throw MealPhotoFileStoreFailure.invalidIdentifier }
        return photos
    }
}
