import Foundation

/// Every folder that holds the person's data outside the database. A folder that a store
/// adds later belongs here, or in the kept list of the folder test, before it can ship.
enum LocalDataFolders {
    enum Base: String, CaseIterable { case support, caches, temporary }

    /// The folders themselves stay; everything inside them is removed.
    static let all: [(base: Base, name: String)] = [
        // Stop receipts go first (see `removeAll`), so no take can be offered again.
        (.support, "RecordingCaptures"),
        (.support, "Recordings"),
        (.support, "RecordingDeletionStaging"),
        (.support, "MedicalDocuments"),
        (.support, "ConversationSentPhotos"),
        (.support, "MealPhotos"),
        (.support, "PreservedBeforeRestore"),
        (.support, "ICloudBackup/Staging"),
        (.support, "ICloudBackup/Restore"),
        (.caches, "SpeechTranscription"),
        (.temporary, "OrotRecordingExports"),
        (.temporary, "OrotMealPhotoExports"),
    ]

    /// A stopped take waits under this name, directly in Application Support, while it moves.
    static let movingTakePrefix = ".pending-recording-"
}

/// Removes the person's files. One file that cannot be removed never keeps the others, and
/// its path is returned, so a later start removes exactly that file and nothing newer.
/// Paths are relative (`support/Recordings/<name>`) and are never logged.
struct LocalDataFiles {
    let roots: [LocalDataFolders.Base: URL]
    var fileManager = FileManager.default
    var removeItem: (URL) throws -> Void = { try FileManager.default.removeItem(at: $0) }

    static func device(_ fileManager: FileManager = .default) throws -> LocalDataFiles {
        func folder(_ directory: FileManager.SearchPathDirectory) throws -> URL {
            guard let url = fileManager.urls(for: directory, in: .userDomainMask).first
            else { throw CocoaError(.fileNoSuchFile) }
            return url
        }
        return try LocalDataFiles(roots: [
            .support: folder(.applicationSupportDirectory),
            .caches: folder(.cachesDirectory),
            .temporary: fileManager.temporaryDirectory,
        ])
    }

    /// Rejects before removing anything when a folder cannot be listed: its files could not
    /// be named, so nothing could finish the removal later.
    func removeAll() throws -> [String] {
        var paths: [String] = []
        for (base, name) in LocalDataFolders.all {
            paths += try names(in: base, name).map { "\(base.rawValue)/\(name)/\($0)" }
        }
        paths += try names(in: .support, nil)
            .filter { $0.hasPrefix(LocalDataFolders.movingTakePrefix) }
            .map { "\(LocalDataFolders.Base.support.rawValue)/\($0)" }
        let receiptsFirst = paths.filter { $0.hasSuffix(".stopped") } + paths.filter { !$0.hasSuffix(".stopped") }
        return remove(receiptsFirst)
    }

    /// Returns the paths that are still there. A path outside the folders above is dropped.
    func remove(_ paths: [String]) -> [String] {
        paths.filter { path in
            guard let url = url(path), exists(url) else { return false }
            try? removeItem(url)
            return exists(url)
        }
    }

    private func names(in base: LocalDataFolders.Base, _ folder: String?) throws -> [String] {
        guard let root = roots[base] else { throw CocoaError(.fileNoSuchFile) }
        let url = folder.map { root.appendingPathComponent($0, isDirectory: true) } ?? root
        guard exists(url) else { return [] }
        return try fileManager.contentsOfDirectory(atPath: url.path).sorted()
    }

    private func url(_ path: String) -> URL? {
        let parts = path.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2, let base = LocalDataFolders.Base(rawValue: parts[0]), let root = roots[base] else { return nil }
        let name = (parts[1] as NSString).lastPathComponent
        guard !name.isEmpty, name != ".", name != ".." else { return nil }
        let folder = (parts[1] as NSString).deletingLastPathComponent
        let known = LocalDataFolders.all.contains { $0.base == base && $0.name == folder }
            || (base == .support && folder.isEmpty && name.hasPrefix(LocalDataFolders.movingTakePrefix))
        return known ? root.appendingPathComponent(parts[1]) : nil
    }

    /// Reads the entry itself: a link to a missing file still has to go.
    private func exists(_ url: URL) -> Bool {
        (try? fileManager.attributesOfItem(atPath: url.path)) != nil
    }
}
