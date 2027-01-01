import Foundation

/// Loads one picked original when asked; nil when its bytes cannot be read.
typealias MealPhotoOriginalLoader = (_ loaded: @escaping (Data?) -> Void) -> Void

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
        case readFailed = "read_failed"
        case tooLarge = "too_large"
        case protectionUnavailable = "protection_unavailable"
        case storageFull = "storage_full"
        case failed
    }

    let store: MealPhotoFileStore
    var makeIdentifier: () -> String = { UUID().uuidString.lowercased() }
    var lockWait: MealPhotoLockWait = .device

    /// A device lock never leaves a photo out: a store that it broke is repeated after the unlock.
    func importOriginal(_ original: Data) -> [String: Any] {
        lockWait.run {
            importOnce(original)
        } isBroken: { result in
            let reason = (result["reason"] as? String).flatMap(Reason.init(rawValue:))
            return reason == .protectionUnavailable || reason == .failed
        }
    }

    private func importOnce(_ original: Data) -> [String: Any] {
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

    /// Imports originals one at a time, in selection order: the next one is loaded only after the
    /// previous one is stored and released, so memory does not grow with the number of photos.
    /// An original that cannot be read or stored becomes a failure in its place and the others
    /// continue; one that could not be read during a device lock is read again after the unlock,
    /// because the picker's error does not tell a lock from other causes. When the owner is gone
    /// nothing more is loaded, the new files are removed, and the request ends without photos.
    /// `onProgress` gets how many originals are done, from 0.
    func importEach(
        _ originals: [MealPhotoOriginalLoader],
        on queue: DispatchQueue,
        isCurrent: @escaping () -> Bool,
        onProgress: @escaping (Int) -> Void = { _ in },
        completion: @escaping ([[String: Any]]) -> Void,
    ) {
        var results: [[String: Any]] = []
        func next(isRepeat: Bool = false) {
            guard isCurrent() else {
                discard(results)
                completion([])
                return
            }
            if !isRepeat {
                onProgress(results.count)
            }
            guard results.count < originals.count else {
                completion(results)
                return
            }
            let load = originals[results.count]
            let locksBefore = lockWait.lockCount
            load { data in
                queue.async {
                    guard isCurrent() else { next(); return }
                    if data == nil, lockWait.waitOut(since: locksBefore) {
                        return queue.async { next(isRepeat: true) }
                    }
                    // No bytes from an advertised provider is not an unsupported format.
                    autoreleasepool {
                        results.append(data.map(importOriginal) ?? ["status": "failed", "reason": Reason.readFailed.rawValue])
                    }
                    // A new turn lets this block release its original before the next one loads.
                    queue.async { next() }
                }
            }
        }
        queue.async { next() }
    }

    func discard(_ results: [[String: Any]]) {
        results.compactMap { $0["id"] as? String }.forEach { try? store.discard($0) }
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

/// Memory-only ownership for failed picker originals. All access runs on the module work queue.
/// Successful and abandoned providers are not retained, and only an exact unclaimed batch may retry.
final class MealAlbumRetrySelection {
    struct Entry {
        let id: String
        let position: Int
        let loader: MealPhotoOriginalLoader

        func result(_ value: [String: Any]) -> [String: Any] {
            guard value["status"] as? String == "failed" else { return value }
            var failure = value
            failure["retryId"] = id
            failure["position"] = position
            return failure
        }
    }

    private var entries: [String: Entry] = [:]
    private var reading: Set<String> = []

    func retainFailures(_ results: [[String: Any]], originals: [MealPhotoOriginalLoader]) -> [[String: Any]] {
        guard results.count == originals.count else { return results }
        return results.enumerated().map { position, result in
            guard result["status"] as? String == "failed" else { return result }
            let entry = Entry(id: UUID().uuidString, position: position + 1, loader: originals[position])
            entries[entry.id] = entry
            return entry.result(result)
        }
    }

    func begin(_ ids: [String]) -> [Entry]? {
        let unique = Set(ids)
        guard !ids.isEmpty, unique.count == ids.count, reading.isDisjoint(with: unique) else { return nil }
        let selected = ids.compactMap { entries[$0] }
        guard selected.count == ids.count else { return nil }
        reading.formUnion(unique)
        return selected
    }

    func current(_ batch: [Entry]) -> Bool {
        batch.allSatisfy { entries[$0.id] != nil && reading.contains($0.id) }
    }

    func finish(_ batch: [Entry], results: [[String: Any]]) -> [[String: Any]] {
        defer { reading.subtract(batch.map(\.id)) }
        guard results.count == batch.count, current(batch) else { return [] }
        return zip(batch, results).map { entry, result in
            if result["status"] as? String == "stored" {
                entries.removeValue(forKey: entry.id)
            }
            return entry.result(result)
        }
    }

    func release(_ ids: [String]) {
        ids.forEach { entries.removeValue(forKey: $0) }
    }
}
