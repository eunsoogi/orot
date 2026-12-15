import Foundation
import ImageIO
import Vision

/// Compares only on-device, unmarked meal copies. Feature prints remain in this job;
/// the caller selects and revalidates eligible saved examples under its data owner.
enum MealPhotoVisualSimilarity {
    static let maxExamples = 12

    static func compare(query: String, examples: [String], store: MealPhotoFileStore) -> [[String: Any]] {
        guard VNGenerateImageFeaturePrintRequest.supportedRevisions.contains(VNGenerateImageFeaturePrintRequestRevision2),
              let reference = feature(query, store: store) else { return [] }
        var seen: Set<String> = [query]
        var matches: [(id: String, distance: Float)] = []
        for id in examples.prefix(maxExamples) where seen.insert(id).inserted {
            guard let candidate = feature(id, store: store) else { continue }
            var distance: Float = 0
            guard (try? reference.computeDistance(&distance, to: candidate)) != nil,
                  distance.isFinite, distance >= 0 else { continue }
            matches.append((id, distance))
        }
        return matches
            .sorted { $0.distance == $1.distance ? $0.id < $1.id : $0.distance < $1.distance }
            .map { ["id": $0.id, "distance": $0.distance] }
    }

    private static func feature(_ id: String, store: MealPhotoFileStore) -> VNFeaturePrintObservation? {
        autoreleasepool {
            guard let url = try? store.existingFileURL(id, .display),
                  let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
                  values.isRegularFile == true, values.isSymbolicLink != true,
                  let image = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
                  let sample = CGImageSourceCreateThumbnailAtIndex(
                      image, 0, [
                          kCGImageSourceCreateThumbnailFromImageAlways: true,
                          kCGImageSourceCreateThumbnailWithTransform: true,
                          kCGImageSourceThumbnailMaxPixelSize: 512,
                      ] as CFDictionary,
                  ) else { return nil }
            let request = VNGenerateImageFeaturePrintRequest()
            request.revision = VNGenerateImageFeaturePrintRequestRevision2
            do {
                try VNImageRequestHandler(cgImage: sample, orientation: .up).perform([request])
                return request.results?.first as? VNFeaturePrintObservation
            } catch {
                return nil
            }
        }
    }
}
