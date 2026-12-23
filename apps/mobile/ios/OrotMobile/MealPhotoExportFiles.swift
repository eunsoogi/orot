import Foundation

enum MealPhotoExportFailure: Error, Equatable {
    case busy
    case backupExclusionNotApplied
    case cleanupFailed
    case invalidName
    case stampFailed(MealPhotoImporter.Reason)
    case cancelled
}

/// Temporary copies of stamped meal photos for one share sheet.
///
/// The folder rules are the recording export's (`ProtectedExportFolder`): one active export,
/// protected copies excluded from device backup, and a sweep after a process restart. Each copy
/// is written from the stamped file's bytes under its export name, so the stamp record kept as
/// an extended attribute never leaves the app. Names come from JavaScript and must match
/// `orot-meal-YYYYMMDD-HHMM-N.jpg`, which also keeps them inside the export directory.
enum MealPhotoExportFiles {
    static let folder = ProtectedExportFolder(
        name: "OrotMealPhotoExports",
        failures: ProtectedExportFolderFailures(
            busy: MealPhotoExportFailure.busy,
            backupExclusionNotApplied: MealPhotoExportFailure.backupExclusionNotApplied,
            cleanupFailed: MealPhotoExportFailure.cleanupFailed,
        ),
    )
    private static let lock = NSLock()
    private static var current: Request?

    /// Request state is read and written only under the enclosing lock.
    final class Request: @unchecked Sendable {
        fileprivate var cancelled = false
        fileprivate init() {}
    }

    static func isExportName(_ name: String) -> Bool {
        name.range(of: #"^orot-meal-[0-9]{8}-[0-9]{4}-[0-9]+\.jpg$"#, options: .regularExpression) != nil
    }

    /// Stamped copies of the exported photos, drawn one at a time where missing or stale, so
    /// memory does not grow with the count. Any photo that cannot be stamped stops the export;
    /// photos whose display copy is gone are only counted.
    static func stampedSources(
        _ items: [[String: Any]],
        store: MealPhotoFileStore,
        request: Request,
    ) throws -> (sources: [(source: URL, name: String)], missing: Int) {
        var sources: [(source: URL, name: String)] = []
        var missing = 0
        for item in items {
            try throwIfCancelled(request)
            guard let id = item["id"] as? String, let text = item["text"] as? String,
                  let key = item["key"] as? String, let name = item["name"] as? String
            else { throw MealPhotoExportFailure.invalidName }
            // Drawing leaves autoreleased image buffers.
            switch autoreleasepool(invoking: { store.ensureStamped(id, text: text, key: key) }) {
            case let .ready(url): sources.append((url, name))
            case .missing: missing += 1
            case let .failed(reason): throw MealPhotoExportFailure.stampFailed(reason)
            }
        }
        try throwIfCancelled(request)
        return (sources, missing)
    }

    /// Copies each source under its name into a new export directory, or leaves nothing behind.
    static func copy(
        _ sources: [(source: URL, name: String)],
        request: Request? = nil,
    ) throws -> (directory: URL, files: [URL]) {
        let names = sources.map(\.name)
        guard !sources.isEmpty, Set(names).count == names.count, names.allSatisfy(isExportName) else {
            throw MealPhotoExportFailure.invalidName
        }
        let directory = try folder.begin()
        return try withCopyFailureCleanup(directory) {
            var files: [URL] = []
            for (source, name) in sources {
                if let request {
                    try throwIfCancelled(request)
                }
                let target = directory.appendingPathComponent(name, isDirectory: false)
                try autoreleasepool {
                    try Data(contentsOf: source).write(to: target, options: [.atomic, .completeFileProtection])
                }
                try folder.protect(target)
                files.append(target)
            }
            if let request {
                try throwIfCancelled(request)
            }
            return (directory, files)
        }
    }

    /// Roll back a failed copy without replacing the error reported by that operation.
    static func withCopyFailureCleanup<T>(_ directory: URL, operation: () throws -> T) throws -> T {
        do {
            return try operation()
        } catch let copyError {
            do {
                try finish(directory)
            } catch {
                // Finish already abandoned the directory. Do not log errors that can contain private paths.
                NSLog("Meal photo export cleanup failed; the next export will retry removal.")
            }
            throw copyError
        }
    }

    /// Removes an export directory. When that fails the slot is freed anyway and the next export
    /// sweeps the folder, so one failed cleanup cannot block every later export until a restart.
    static func finish(_ directory: URL) throws {
        do {
            try folder.finish(directory)
        } catch {
            folder.abandon(directory)
            throw error
        }
    }

    /// Preserve the share sheet's outcome when removal fails. Finish releases the
    /// slot, and the next export sweeps any directory still on disk.
    static func finishAfterPresentation(_ directory: URL) -> Bool {
        try? finish(directory)
        return true
    }

    /// Bind all asynchronous phases to one request; a later request cannot revive an earlier one.
    @discardableResult
    static func beginRequest() -> Request {
        lock.lock()
        defer { lock.unlock() }
        let request = Request()
        current = request
        return request
    }

    static func cancel() {
        lock.lock()
        current?.cancelled = true
        lock.unlock()
    }

    static func isCurrent(_ request: Request) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return current === request && !request.cancelled
    }

    static func throwIfCancelled(_ request: Request) throws {
        guard isCurrent(request) else { throw MealPhotoExportFailure.cancelled }
    }
}
