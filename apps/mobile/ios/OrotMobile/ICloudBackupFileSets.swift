import Foundation

/// One permanent file in a registered file set.
struct BackupFileEntry: Equatable {
    let setID: String
    let name: String
    let url: URL
    let size: Int
    let modified: Date
}

/// A directory of files that belong in every iCloud backup.
///
/// The backup engine, manifest and restore iterate over registered sets only,
/// so adding a set means adding one registry entry and its test. Only
/// permanent files are included: names that start with a dot, such as
/// `.pending-delete-` and `.recovery-` files of a two-phase delete, are never
/// backed up.
struct BackupFileSet {
    let id: String
    let directory: URL
    /// Decides on a bare file name; the dot rule above is applied first.
    let includes: (String) -> Bool
    /// Protection applied to files placed back by a restore.
    let restoreProtection: FileProtectionType
    /// Whether restored files keep the store's exclusion from device backup.
    let excludedFromDeviceBackup: Bool

    func accepts(_ name: String) -> Bool {
        !name.hasPrefix(".") && !name.contains("/") && includes(name)
    }

    /// Lists permanent files sorted by name. A set whose directory does not
    /// exist yet has no files; the directory is never created here.
    func files(fileManager: FileManager = .default) throws -> [BackupFileEntry] {
        guard fileManager.fileExists(atPath: directory.path) else { return [] }
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        return try fileManager.contentsOfDirectory(at: directory, includingPropertiesForKeys: keys)
            .filter { accepts($0.lastPathComponent) }
            .compactMap { url in
                let values = try url.resourceValues(forKeys: Set(keys))
                guard values.isRegularFile == true, let size = values.fileSize,
                      let modified = values.contentModificationDate else { return nil }
                return BackupFileEntry(setID: id, name: url.lastPathComponent, url: url, size: size, modified: modified)
            }
            .sorted { $0.name < $1.name }
    }
}

/// The single registry of backed-up file sets.
enum ICloudBackupFileSets {
    static let recordings = "recordings"
    static let medicalDocuments = "medicalDocuments"
    static let mealPhotos = "mealPhotos"

    static func registered(applicationSupport: URL) -> [BackupFileSet] {
        [
            // `RecordingFileSecurity`: `<UUID>.m4a` or `<UUID>.caf`.
            BackupFileSet(
                id: recordings,
                directory: applicationSupport.appendingPathComponent("Recordings", isDirectory: true),
                includes: { uuidName($0, suffixes: [".m4a", ".caf"]) },
                restoreProtection: .complete,
                excludedFromDeviceBackup: false,
            ),
            // `MedicalDocumentFileStore`: `<UUID>.<supported extension>`.
            BackupFileSet(
                id: medicalDocuments,
                directory: applicationSupport.appendingPathComponent("MedicalDocuments", isDirectory: true),
                includes: { uuidName($0, suffixes: [".pdf", ".txt", ".jpg", ".heic", ".png"]) },
                restoreProtection: .complete,
                excludedFromDeviceBackup: true,
            ),
            // `MealPhotoFileStore`: display `<uuid>.jpg` and thumbnail
            // `<uuid>.thumb.jpg`. Photo order lives in the database.
            BackupFileSet(
                id: mealPhotos,
                directory: applicationSupport.appendingPathComponent("MealPhotos", isDirectory: true),
                includes: { uuidName($0, suffixes: [".thumb.jpg", ".jpg"]) },
                restoreProtection: .complete,
                excludedFromDeviceBackup: false,
            ),
        ]
    }

    /// True when `name` is a UUID followed by exactly one of `suffixes`.
    static func uuidName(_ name: String, suffixes: [String]) -> Bool {
        guard let suffix = suffixes.first(where: name.hasSuffix) else { return false }
        return UUID(uuidString: String(name.dropLast(suffix.count))) != nil
    }
}
