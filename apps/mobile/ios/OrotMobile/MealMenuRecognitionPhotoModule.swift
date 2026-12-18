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

    /// Reads only the clean display. Returns one bounded local group per
    /// approved photo; an unreadable or truncated group cannot prove uniqueness.
    @objc(readCleanPackageLabelGroups:resolver:rejecter:)
    public func readCleanPackageLabelGroups(
        _ ids: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: @escaping RCTPromiseRejectBlock,
    ) {
        work.async {
            let groups = Self.packageLabelGroups(ids, store: self.store)
            resolve(groups.map { ["photoId": $0.photoId, "lines": $0.lines, "complete": $0.complete] as [String: Any] })
        }
    }

    struct PackageLabelGroup {
        let photoId: String
        let lines: [String]
        let complete: Bool
    }

    static func packageLabelGroups(
        _ ids: [String],
        read: (String) -> MedicalDocumentTextRecognition.RecognizedLines?,
    ) -> [PackageLabelGroup] {
        guard (1 ... maximumPhotos).contains(ids.count), Set(ids).count == ids.count else { return [] }
        return ids.map { id in
            var lines: [String] = []
            var seen: Set<String> = []
            guard let evidence = read(id) else {
                return PackageLabelGroup(photoId: id, lines: lines, complete: false)
            }
            var complete = !evidence.omittedObservations
            for rawLine in evidence.lines {
                let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !line.isEmpty, seen.insert(line).inserted else { continue }
                guard line.utf16.count <= maximumPackageLabelLength,
                      !line.unicodeScalars.contains(where: { $0.value < 32 })
                else {
                    complete = false
                    continue
                }
                if lines.count == maximumPackageLabelLines {
                    return PackageLabelGroup(photoId: id, lines: lines, complete: false)
                }
                lines.append(line)
            }
            return PackageLabelGroup(photoId: id, lines: lines, complete: complete)
        }
    }

    static func packageLabelGroups(_ ids: [String], store: MealPhotoFileStore) -> [PackageLabelGroup] {
        packageLabelGroups(ids) { id in
            // At full display resolution, language correction can replace an
            // unfamiliar but real brand with a more common word.
            guard let url = try? store.existingFileURL(id, .display),
                  let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
            else { return nil }
            return try? MedicalDocumentTextRecognition.recognizeLineEvidence(
                in: image,
                correctsLanguage: false,
                minimumConfidence: 0.8,
            )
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
