import Foundation

enum MealPhotoExportFailure: Error, Equatable {
    case busy
    case backupExclusionNotApplied
    case cleanupFailed
    case invalidName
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
    private static var cancelled = false

    static func isExportName(_ name: String) -> Bool {
        name.range(of: #"^orot-meal-[0-9]{8}-[0-9]{4}-[0-9]{1,3}\.jpg$"#, options: .regularExpression) != nil
    }

    /// Copies each source under its name into a new export directory, or leaves nothing behind.
    static func copy(
        _ sources: [(source: URL, name: String)],
        render: (URL) throws -> Data = { try Data(contentsOf: $0) },
    ) throws -> (directory: URL, files: [URL]) {
        let names = sources.map(\.name)
        guard !sources.isEmpty, Set(names).count == names.count, names.allSatisfy(isExportName) else {
            throw MealPhotoExportFailure.invalidName
        }
        let directory = try folder.begin()
        do {
            var files: [URL] = []
            for (source, name) in sources {
                let target = directory.appendingPathComponent(name, isDirectory: false)
                try render(source).write(to: target, options: [.atomic, .completeFileProtection])
                try folder.protect(target)
                files.append(target)
            }
            return (directory, files)
        } catch {
            try finish(directory)
            throw error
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

    /// Starts a new request; a cancellation from an earlier one does not carry over.
    static func beginRequest() {
        lock.lock()
        cancelled = false
        lock.unlock()
    }

    /// Stops the preparing export, for example when the app is locked or leaves the foreground.
    static func cancel() {
        lock.lock()
        cancelled = true
        lock.unlock()
    }

    static func throwIfCancelled() throws {
        lock.lock()
        defer { lock.unlock() }
        if cancelled {
            throw MealPhotoExportFailure.cancelled
        }
    }
}
