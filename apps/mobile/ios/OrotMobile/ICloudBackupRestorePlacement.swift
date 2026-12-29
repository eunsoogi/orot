import CryptoKit
import Foundation

/// Places a downloaded snapshot without overwriting anything on the device.
///
/// Files go first and the database last, so the app opens a restored database
/// only when its files are in place. A device file is never overwritten: a
/// file with the same name and other contents, and SQLite sidecars left
/// without their database, are moved to `preserved` first. The database is
/// renamed into place only if no database file exists, in one exclusive
/// rename, so a database that appeared meanwhile is never replaced.
///
/// Every move is recorded. When a step fails before the database is in place,
/// the moves are undone newest first: restored files go back to the restore
/// folder and moved-aside device files back to their places, so the device is
/// as it was. Undoing never overwrites either; a move that cannot be undone
/// leaves the rest as it is and the install fails with `stoppedPartway`.
struct ICloudBackupRestorePlacement {
    let sets: [BackupFileSet]
    let database: URL
    /// `PreservedBeforeRestore/<time>`, created only when something is moved.
    let preserved: URL
    /// Runs right before the database rename. Host tests use it to lose the
    /// race against a database that appears meanwhile.
    var willPlaceDatabase: () throws -> Void = {}
    /// Runs before every single move. Host tests use it to stop at each one.
    var willMove: () throws -> Void = {}
    private var fileManager: FileManager {
        .default
    }

    static let sidecarSuffixes = ["-wal", "-shm", "-journal"]

    /// One move this install made, so a failure can put it back.
    private struct Move {
        let from: URL
        let to: URL
    }

    func install(_ directory: ICloudBackupRestoreDirectory) throws -> ICloudBackupRestoreResult {
        let restored = directory.restored
        guard fileManager.fileExists(atPath: restored.path),
              !Self.sidecarSuffixes.contains(where: { fileManager.fileExists(atPath: restored.path + $0) })
        else { throw ICloudBackupRestoreError.restoredDatabaseInvalid }
        guard !fileManager.fileExists(atPath: database.path) else { throw ICloudBackupRestoreError.databasePresent }
        var result = ICloudBackupRestoreResult()
        var moves: [Move] = []
        do {
            try placeFiles(from: directory.files, into: &result, moves: &moves)
            for suffix in Self.sidecarSuffixes {
                let sidecar = URL(fileURLWithPath: database.path + suffix)
                if fileManager.fileExists(atPath: sidecar.path) {
                    try moveAside(sidecar, folder: "database", into: &result, moves: &moves)
                }
            }
            try willPlaceDatabase()
            guard renamex_np(restored.path, database.path, UInt32(RENAME_EXCL)) == 0 else {
                throw errno == EEXIST ? ICloudBackupRestoreError.databasePresent : ICloudBackupFailure.failed
            }
        } catch {
            guard undo(moves) else { throw ICloudBackupRestoreError.stoppedPartway }
            throw error
        }
        Self.protect(database, .complete, excluded: nil)
        return result
    }

    private func placeFiles(
        from root: URL,
        into result: inout ICloudBackupRestoreResult,
        moves: inout [Move],
    ) throws {
        guard fileManager.fileExists(atPath: root.path) else { return }
        for folder in try fileManager.contentsOfDirectory(atPath: root.path).sorted() {
            let names = try fileManager.contentsOfDirectory(atPath: root.appendingPathComponent(folder).path).sorted()
            guard let set = sets.first(where: { $0.id == folder }) else {
                result.skippedFiles += names.count
                continue
            }
            try fileManager.createDirectory(at: set.directory, withIntermediateDirectories: true)
            for name in names {
                let source = root.appendingPathComponent(folder).appendingPathComponent(name)
                guard set.accepts(name) else {
                    result.skippedFiles += 1
                    continue
                }
                let target = set.directory.appendingPathComponent(name)
                if fileManager.fileExists(atPath: target.path) {
                    if try Self.sha256(target) == Self.sha256(source) {
                        result.unchangedFiles += 1
                        continue
                    }
                    try moveAside(target, folder: set.id, into: &result, moves: &moves)
                    result.movedAsideFiles += 1
                }
                // `moveItem` fails instead of replacing a file that appeared meanwhile.
                try move(source, to: target, moves: &moves)
                Self.protect(target, set.restoreProtection, excluded: set.excludedFromDeviceBackup)
                result.placedFiles += 1
            }
        }
    }

    private func moveAside(
        _ url: URL,
        folder: String,
        into result: inout ICloudBackupRestoreResult,
        moves: inout [Move],
    ) throws {
        let destination = preserved.appendingPathComponent(folder, isDirectory: true)
        try Self.createProtectedDirectory(preserved)
        try fileManager.createDirectory(at: destination, withIntermediateDirectories: true)
        try move(url, to: destination.appendingPathComponent(url.lastPathComponent), moves: &moves)
        result.preserved = true
    }

    private func move(_ from: URL, to: URL, moves: inout [Move]) throws {
        try willMove()
        try fileManager.moveItem(at: from, to: to)
        moves.append(Move(from: from, to: to))
    }

    /// Puts every move back, newest first. Returns whether all went back.
    private func undo(_ moves: [Move]) -> Bool {
        var complete = true
        for move in moves.reversed() {
            do {
                try fileManager.moveItem(at: move.to, to: move.from)
            } catch {
                complete = false
            }
        }
        if complete {
            Self.removeEmptyFolders(preserved)
        }
        return complete
    }

    /// Removes `url` and its folders when they hold no files; `rmdir` never
    /// removes a folder that still has something in it.
    private static func removeEmptyFolders(_ url: URL) {
        for name in (try? FileManager.default.contentsOfDirectory(atPath: url.path)) ?? [] {
            removeEmptyFolders(url.appendingPathComponent(name))
        }
        rmdir(url.path)
    }

    /// Creates a folder with complete protection, excluded from device backup.
    static func createProtectedDirectory(_ url: URL) throws {
        guard !FileManager.default.fileExists(atPath: url.path) else { return }
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        protect(url, .complete, excluded: true)
    }

    static func protect(_ url: URL, _ protection: FileProtectionType, excluded: Bool?) {
        #if os(iOS)
            try? FileManager.default.setAttributes([.protectionKey: protection], ofItemAtPath: url.path)
        #endif
        guard let excluded else { return }
        var values = URLResourceValues()
        values.isExcludedFromBackup = excluded
        var target = url
        try? target.setResourceValues(values)
    }

    static func sha256(_ url: URL) throws -> Data {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hasher.update(data: chunk)
        }
        return Data(hasher.finalize())
    }
}

/// Starting fresh without the key. Nothing is deleted: the database that cannot be opened is
/// kept in `preserved`, laid out as a restore does, so an empty one can be created.
extension ICloudBackupRestorePlacement {
    /// Ends the name of a preserved folder until everything is in it. Its rename is the one
    /// step that finishes the move; until then, the next start puts everything back.
    static let unfinishedSuffix = ".moving"
    /// An empty database names none of the files in these folders. The app removes such photos
    /// and documents, and recordings would stay unseen and be copied into every new backup.
    /// So all four are kept together with the database.
    static let recordFolders = ["MealPhotos", "MedicalDocuments", "ConversationSentPhotos", "Recordings"]

    /// Returns false, with nothing moved, when `keyIsMissing` says that the key is there.
    func setDatabaseAside(keyIsMissing: () throws -> Bool) throws -> Bool {
        let unfinished = URL(fileURLWithPath: preserved.path + Self.unfinishedSuffix, isDirectory: true)
        guard Self.freeSlot(preserved) == preserved else { throw ICloudBackupFailure.failed }
        guard try keyIsMissing() else { return false }
        var moves: [Move] = []
        do {
            for (kept, original) in Self.keptFiles(in: unfinished, database: database)
                where fileManager.fileExists(atPath: original.path)
            {
                try Self.createProtectedDirectory(unfinished)
                try fileManager.createDirectory(at: kept.deletingLastPathComponent(), withIntermediateDirectories: true)
                try move(original, to: kept, moves: &moves)
            }
            if !moves.isEmpty {
                try willMove()
                try fileManager.moveItem(at: unfinished, to: preserved)
            }
        } catch {
            guard undo(moves) else { throw ICloudBackupRestoreError.stoppedPartway }
            Self.removeEmptyFolders(unfinished)
            throw error
        }
        return true
    }

    /// Puts back what a move that never finished had taken. Call it before anything looks for
    /// the database. Nothing is replaced: if another database is in place by now, everything
    /// taken stays kept. Without one, the database goes back with its sidecars, the files of
    /// a folder that was made again join the new ones, and only a file whose name is in use
    /// stays kept.
    static func undoInterruptedMoves(database: URL, preservedRoot: URL, willMove: () throws -> Void = {}) throws {
        let files = FileManager.default
        guard files.fileExists(atPath: preservedRoot.path) else { return }
        for name in try files.contentsOfDirectory(atPath: preservedRoot.path) where name.hasSuffix(unfinishedSuffix) {
            let unfinished = preservedRoot.appendingPathComponent(name, isDirectory: true)
            let taken = keptFiles(in: unfinished, database: database).filter { files.fileExists(atPath: $0.kept.path) }
            let folders = Set(recordFolders)
            let replaced = taken.contains {
                !folders.contains($0.kept.lastPathComponent) && files.fileExists(atPath: $0.original.path)
            }
            if !replaced {
                for (kept, original) in taken {
                    try putBack(kept, to: original, willMove: willMove)
                }
                removeEmptyFolders(unfinished)
            }
            if files.fileExists(atPath: unfinished.path) {
                let slot = preservedRoot.appendingPathComponent(String(name.dropLast(unfinishedSuffix.count)), isDirectory: true)
                try files.moveItem(at: unfinished, to: freeSlot(slot, taken: [""]))
            }
        }
    }

    /// The slot itself, or the same name with a number when an earlier folder has it: names
    /// have whole seconds, and the clock can go back.
    static func freeSlot(_ slot: URL, taken suffixes: [String] = ["", unfinishedSuffix]) -> URL {
        var free = slot
        var number = 1
        while suffixes.contains(where: { FileManager.default.fileExists(atPath: free.path + $0) }) {
            number += 1
            free = slot.deletingLastPathComponent().appendingPathComponent("\(slot.lastPathComponent)-\(number)", isDirectory: true)
        }
        return free
    }

    private static func putBack(_ kept: URL, to original: URL, willMove: () throws -> Void) throws {
        let files = FileManager.default
        guard files.fileExists(atPath: original.path) else {
            try willMove()
            return try files.moveItem(at: kept, to: original)
        }
        guard kept.isFolder, original.isFolder else { return }
        for name in try files.contentsOfDirectory(atPath: kept.path) {
            try putBack(kept.appendingPathComponent(name), to: original.appendingPathComponent(name), willMove: willMove)
        }
    }

    /// Where each file or folder is kept, and where it belongs.
    private static func keptFiles(in slot: URL, database: URL) -> [(kept: URL, original: URL)] {
        let support = slot.deletingLastPathComponent().deletingLastPathComponent()
        return ([""] + sidecarSuffixes).map { suffix in
            (slot.appendingPathComponent("database/\(database.lastPathComponent)\(suffix)"), URL(fileURLWithPath: database.path + suffix))
        } + recordFolders.map { (slot.appendingPathComponent($0), support.appendingPathComponent($0)) }
    }
}

private extension URL {
    var isFolder: Bool {
        var folder: ObjCBool = false
        return FileManager.default.fileExists(atPath: path, isDirectory: &folder) && folder.boolValue
    }
}
