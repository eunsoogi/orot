import Foundation
import ImageIO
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
    private static let maximumPackageLabelLines = 8
    private static let maximumPackageLabelLength = 60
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

    /// Reads clean stored pixels locally at display resolution, before the additional
    /// outbound resize. No text, path, or pixels are logged or cached; unreadable
    /// labels are a harmless miss. The bridge returns only bounded candidate lines.
    @objc(readCleanPackageLabels:resolver:rejecter:)
    public func readCleanPackageLabels(
        _ ids: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        work.async {
            resolve(Self.packageLabels(ids, store: self.store))
        }
    }

    static func packageLabels(_ ids: [String], store: MealPhotoFileStore) -> [String] {
        guard (1 ... maximumPhotos).contains(ids.count) else { return [] }
        var lines: [String] = []
        for id in ids {
            // Use the full clean display. Language correction can replace an
            // unfamiliar but real brand with a more common word.
            guard let url = try? store.existingFileURL(id, .display),
                  let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
                  let read = try? MedicalDocumentTextRecognition.recognizeLines(
                      in: image,
                      correctsLanguage: false,
                      minimumConfidence: 0.8,
                  )
            else { continue }
            lines.append(contentsOf: read
                .filter { !$0.isEmpty && $0.count <= maximumPackageLabelLength }
                .prefix(maximumPackageLabelLines - lines.count))
            if lines.count >= maximumPackageLabelLines {
                break
            }
        }
        return lines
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
