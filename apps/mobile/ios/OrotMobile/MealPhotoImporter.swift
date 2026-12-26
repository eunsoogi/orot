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
                results.compactMap { $0["id"] as? String }.forEach { try? store.discard($0) }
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
                    if data == nil, lockWait.waitOut(since: locksBefore) {
                        return queue.async { next(isRepeat: true) }
                    }
                    // Decoding leaves autoreleased buffers; empty data is reported as unsupported.
                    autoreleasepool { results.append(importOriginal(data ?? Data())) }
                    // A new turn lets this block release its original before the next one loads.
                    queue.async { next() }
                }
            }
        }
        queue.async { next() }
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
