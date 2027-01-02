import Darwin
import Foundation

/// App-owned file locations. Existing on-disk names are retained.
enum LocalDataFolders {
    enum Base: String, CaseIterable { case support, caches, temporary }

    enum Folder: String, CaseIterable {
        case recordingCaptures = "support/RecordingCaptures", recordings = "support/Recordings"
        case recordingDeletionStaging = "support/RecordingDeletionStaging", medicalDocuments = "support/MedicalDocuments"
        case conversationSentPhotos = "support/ConversationSentPhotos", mealPhotos = "support/MealPhotos"
        case preservedBeforeRestore = "support/PreservedBeforeRestore", backup = "support/ICloudBackup"
        case backupStaging = "support/ICloudBackup/Staging", backupRestore = "support/ICloudBackup/Restore", coldOverviewTrace = "support/ColdOverviewTrace"
        case speechTranscription = "caches/SpeechTranscription", cacheContents = "caches/Orot", modelCache = "caches/orot-local-embeddings"
        case temporaryContents = "temporary/Orot", recordingExports = "temporary/OrotRecordingExports", mealPhotoExports = "temporary/OrotMealPhotoExports"

        case supportClearQuarantine = "support/OrotClearPending"
        case cacheClearQuarantine = "caches/Orot/ClearPending", temporaryClearQuarantine = "temporary/Orot/ClearPending"

        var base: Base {
            switch self {
            case .speechTranscription, .cacheContents, .modelCache, .cacheClearQuarantine: .caches
            case .temporaryContents, .recordingExports, .mealPhotoExports, .temporaryClearQuarantine: .temporary
            default: .support
            }
        }

        var name: String {
            String(rawValue.dropFirst(base.rawValue.count + 1))
        }

        func location(under root: URL) -> URL {
            root.appendingPathComponent(name, isDirectory: true)
        }

        func location(fileManager: FileManager = .default) -> URL? {
            guard let root = LocalDataFolders.root(base, fileManager: fileManager) else { return nil }
            return LocalDataFolders.registered(base, name: name, roots: [base: root])
        }
    }

    enum KeptFile: String, CaseIterable {
        case backupStatus = "ICloudBackup/status.json", backupLedger = "ICloudBackup/ledger.json"
        case coldStarts = "ColdOverviewTrace/starts.json"

        func location(under support: URL) -> URL {
            support.appendingPathComponent(rawValue)
        }

        func location(fileManager: FileManager = .default) -> URL? {
            LocalDataFolders.root(.support, fileManager: fileManager).map { location(under: $0) }
        }

        var name: String {
            (rawValue as NSString).lastPathComponent
        }
    }

    static let keptSupport = Set(KeptFile.allCases.map(\.rawValue))
    static func temporaryRoot(fileManager: FileManager = .default) -> URL {
        fileManager.temporaryDirectory
    }

    static func root(_ base: Base, fileManager: FileManager = .default) -> URL? {
        switch base {
        case .support: fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        case .caches: fileManager.urls(for: .cachesDirectory, in: .userDomainMask).first
        case .temporary: temporaryRoot(fileManager: fileManager)
        }
    }

    static func registered(_ base: Base, name: String, roots: [Base: URL]) -> URL? {
        guard Folder.allCases.contains(where: { $0.base == base && $0.name == name }) else { return nil }
        return roots[base]?.appendingPathComponent(name, isDirectory: true)
    }
}

/// All enumeration precedes removal. Deferred receipts name individual leaves,
/// never a tree that could acquire new content before the next attempt.
struct LocalDataFiles {
    let roots: [LocalDataFolders.Base: URL]
    /// Canonical pinned assets supplied by the public-model owner, not inferred from filenames.
    var modelFiles: Set<String> = []
    var fileManager = FileManager.default
    var removeItem: ((URL) throws -> Void)?
    var prepareQuarantine: ((URL) throws -> Void)?
    var beforeRelocation: ((String) throws -> Void)?
    var afterRelocation: ((String) throws -> Void)?

    static func device(modelFiles: Set<String>, _ fileManager: FileManager = .default) throws -> LocalDataFiles {
        var roots: [LocalDataFolders.Base: URL] = [:]
        for base in LocalDataFolders.Base.allCases {
            guard let root = LocalDataFolders.root(base, fileManager: fileManager) else { throw CocoaError(.fileNoSuchFile) }
            roots[base] = root
        }
        return LocalDataFiles(roots: roots, modelFiles: modelFiles)
    }

    private var kept: Set<String> {
        Set(LocalDataFolders.keptSupport.map { "support/\($0)" }).union(modelFiles.map { "caches/\($0)" })
    }

    private var contentRoots: Set<String> {
        Set([
            LocalDataFolders.Folder.cacheContents, .temporaryContents, .speechTranscription, .recordingExports, .mealPhotoExports,
        ].map { "\($0.base.rawValue)/\($0.name)" })
    }

    private var knownContainers: Set<String> {
        Set(LocalDataFolders.Folder.allCases.map { "\($0.base.rawValue)/\($0.name)" }).union(modelRevisionRoots)
    }

    private var modelRevisionRoots: Set<String> {
        // The model owner supplies only current revision paths and controls retirement of earlier revisions.
        Set(modelFiles.compactMap { path in
            let parts = path.split(separator: "/")
            guard parts.count >= 3, parts[0] == LocalDataFolders.Folder.modelCache.name else { return nil }
            return "caches/\(parts[0])/\(parts[1])"
        })
    }

    func removeAll() throws -> [String] {
        var leaves: [String] = []
        var directories: [String] = []
        // A corrupted known folder should still refuse the entire clear, as before.
        for folder in LocalDataFolders.Folder.allCases {
            guard let root = roots[folder.base] else { throw CocoaError(.fileNoSuchFile) }
            let path = "\(folder.base.rawValue)/\(folder.name)"
            let url = root.appendingPathComponent(folder.name)
            if try parentsAreDirectories(path), let type = try kind(url), type != .typeDirectory {
                throw CocoaError(.fileReadUnknown)
            }
        }
        guard let support = roots[.support] else { throw CocoaError(.fileNoSuchFile) }
        if let type = try kind(support) {
            guard type == .typeDirectory else { throw CocoaError(.fileReadUnknown) }
            for name in try fileManager.contentsOfDirectory(atPath: support.path).sorted() {
                try collect("support/\(name)", leaves: &leaves, directories: &directories)
            }
        }
        for path in contentRoots.union(modelRevisionRoots).sorted() {
            try collect(path, leaves: &leaves, directories: &directories)
        }
        let receiptsFirst = leaves.filter { $0.hasSuffix(".stopped") } + leaves.filter { !$0.hasSuffix(".stopped") }
        var quarantine = LocalDataQuarantine(roots: roots, fileManager: fileManager, prepareOverride: prepareQuarantine)
        var pending: [String] = []
        for path in receiptsFirst {
            let receipt: LocalDataQuarantine.Receipt
            if let existing = LocalDataQuarantine.Receipt(path: path) {
                receipt = existing
            } else {
                guard let (base, parts) = components(path) else { throw CocoaError(.fileReadUnknown) }
                try beforeRelocation?(path)
                receipt = try quarantine.relocate(base: base, parts: parts, stopped: path.hasSuffix(".stopped"))
                try afterRelocation?(receipt.opaque)
            }
            pending += remove([receipt.opaque])
        }
        // Never recursively remove a directory. An empty directory may be reclaimed;
        // one with a failed or newer leaf stays, and that leaf's receipt stays exact.
        for path in directories {
            removeEmptyDirectory(path)
        }
        return pending
    }

    func remove(_ paths: [String]) -> [String] {
        paths.filter { opaque in
            if let receipt = LocalDataQuarantine.Receipt(opaque: opaque) {
                return LocalDataQuarantine(roots: roots, fileManager: fileManager).remove(receipt, override: removeItem)
            }
            // Older markers prove a path only, not ownership of its current item.
            // Refuse outside/kept paths; settle an absent entry, never delete a present one.
            guard let (base, parts) = components(opaque), admittedURL(opaque) != nil else { return false }
            return LocalDataQuarantine(roots: roots, fileManager: fileManager).retainLegacy(base: base, parts: parts)
        }
    }

    private func collect(_ path: String, leaves: inout [String], directories: inout [String]) throws {
        if kept.contains(path) {
            return
        }
        guard let url = admittedURL(path) else { throw CocoaError(.fileReadUnknown) }
        guard try parentsAreDirectories(path), let type = try kind(url) else { return }
        if type == .typeDirectory {
            guard LocalDataQuarantine.Receipt(path: path) == nil else { throw CocoaError(.fileReadUnknown) }
            for name in try fileManager.contentsOfDirectory(atPath: url.path).sorted() {
                try collect("\(path)/\(name)", leaves: &leaves, directories: &directories)
            }
            directories.append(path)
        } else {
            leaves.append(path)
        }
    }

    private func components(_ path: String) -> (LocalDataFolders.Base, [String])? {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count >= 2, let base = LocalDataFolders.Base(rawValue: parts[0]),
              parts.dropFirst().allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else { return nil }
        return (base, Array(parts.dropFirst()))
    }

    private func admittedURL(_ path: String) -> URL? {
        guard let (base, parts) = components(path), let root = roots[base], !kept.contains(path),
              base == .support || contentRoots.union(modelRevisionRoots).contains(where: { path == $0 || path.hasPrefix($0 + "/") }) else { return nil }
        return parts.reduce(root) { $0.appendingPathComponent($1) }
    }

    private func parentsAreDirectories(_ path: String) throws -> Bool {
        guard let (base, parts) = components(path), var url = roots[base] else { return false }
        guard try kind(url) == .typeDirectory else { return false }
        for part in parts.dropLast() {
            url.appendPathComponent(part, isDirectory: true)
            guard try kind(url) == .typeDirectory else { return false }
        }
        return true
    }

    private func removeEmptyDirectory(_ path: String) {
        guard !kept.contains(where: { $0.hasPrefix(path + "/") }), !knownContainers.contains(path),
              admittedURL(path) != nil else { return }
        // AT_REMOVEDIR is atomic and cannot remove a non-empty directory.
        try? unlinkPath(path, flags: AT_REMOVEDIR)
    }

    private func unlinkPath(_ path: String, flags: Int32) throws {
        guard let (base, parts) = components(path), let root = roots[base],
              let name = parts.last else { throw CocoaError(.fileReadUnknown) }
        try LocalDataPathAccess.withParent(root: root, parts: parts) { fd, _ in
            guard unlinkat(fd, name, flags) == 0 else { throw LocalDataPathAccess.failure() }
        }
    }

    private func kind(_ url: URL) throws -> FileAttributeType? {
        do {
            guard let type = try fileManager.attributesOfItem(atPath: url.path)[.type] as? FileAttributeType
            else { throw CocoaError(.fileReadUnknown) }
            return type
        } catch let error as CocoaError where error.code == .fileNoSuchFile || error.code == .fileReadNoSuchFile {
            return nil
        }
    }
}
