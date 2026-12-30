import Foundation

/// What the next start does with a move of the unopened database that never finished.
extension ICloudBackupRestorePlacement {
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
}

private extension URL {
    var isFolder: Bool {
        var folder: ObjCBool = false
        return FileManager.default.fileExists(atPath: path, isDirectory: &folder) && folder.boolValue
    }
}
