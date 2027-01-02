import Darwin
import Foundation

/// A receipt names an exclusively owned older leaf, not its original reusable path.
struct LocalDataQuarantine {
    typealias Base = LocalDataFolders.Base
    let roots: [Base: URL]
    var fileManager = FileManager.default
    var prepareOverride: ((URL) throws -> Void)?
    var preparedBases: Set<Base> = []

    private enum Failure: Error, ProtectedFileFailure {
        case directoryUnavailable, invalidIdentifier, fileProtectionUnavailable, backupEligibilityUnavailable, cleanupFailed
    }

    struct Receipt {
        let base: Base
        let token: String
        var opaque: String {
            "quarantine-v1:\(base.rawValue)/\(token)"
        }

        var path: String {
            "\(folder.rawValue)/\(token)"
        }

        var folder: LocalDataFolders.Folder {
            LocalDataQuarantine.folder(base)
        }

        init(base: Base, stopped: Bool) {
            self.base = base
            token = UUID().uuidString.lowercased() + (stopped ? ".stopped" : ".leaf")
        }

        init?(base: Base, token: String) {
            let suffix = token.hasSuffix(".stopped") ? ".stopped" : ".leaf"
            guard token.hasSuffix(suffix), let uuid = UUID(uuidString: String(token.dropLast(suffix.count))),
                  uuid.uuidString.lowercased() + suffix == token else { return nil }
            self.base = base
            self.token = token
        }

        init?(opaque: String) {
            let prefix = "quarantine-v1:"
            guard opaque.hasPrefix(prefix) else { return nil }
            let parts = opaque.dropFirst(prefix.count).split(separator: "/", omittingEmptySubsequences: false)
            guard parts.count == 2, let base = Base(rawValue: String(parts[0])) else { return nil }
            self.init(base: base, token: String(parts[1]))
        }

        init?(path: String) {
            let parts = path.split(separator: "/", omittingEmptySubsequences: false)
            guard let first = parts.first, let base = Base(rawValue: String(first)),
                  let token = parts.last else { return nil }
            guard String(parts.dropLast().joined(separator: "/")) == LocalDataQuarantine.folder(base).rawValue else { return nil }
            self.init(base: base, token: String(token))
        }
    }

    static func folder(_ base: Base) -> LocalDataFolders.Folder {
        switch base {
        case .support: .supportClearQuarantine
        case .caches: .cacheClearQuarantine
        case .temporary: .temporaryClearQuarantine
        }
    }

    private mutating func prepare(_ base: Base, root: URL) throws {
        guard !preparedBases.contains(base) else { return }
        let folder = Self.folder(base)
        let location = folder.location(under: root)
        let parts = folder.name.split(separator: "/").map(String.init)
        // Establish the owner without following any parent link; sync each created ancestor.
        try LocalDataPathAccess.ensureDirectory(root: root, parts: parts)
        try LocalDataPathAccess.withParent(root: root, parts: parts + ["leaf"]) { fd, _ in
            var opened = stat(), visible = stat()
            guard fstat(fd, &opened) == 0, lstat(location.path, &visible) == 0,
                  opened.st_dev == visible.st_dev, opened.st_ino == visible.st_ino else { throw CocoaError(.fileReadUnknown) }
            // Reuse the canonical native protection and backup-exclusion verification.
            if let prepareOverride {
                try prepareOverride(location)
            } else {
                try ProtectedFileDirectory<Failure>(fileManager: fileManager, folder: folder, excludedFromBackup: true,
                                                    logLabel: "local-data-clear-quarantine", rootOverride: location).protect(location)
            }
            guard lstat(location.path, &visible) == 0, opened.st_dev == visible.st_dev,
                  opened.st_ino == visible.st_ino, fsync(fd) == 0 else { throw CocoaError(.fileReadUnknown) }
        }
        preparedBases.insert(base)
    }

    mutating func relocate(base: Base, parts: [String], stopped: Bool) throws -> Receipt {
        guard let root = roots[base] else { throw CocoaError(.fileNoSuchFile) }
        let receipt = Receipt(base: base, stopped: stopped)
        try prepare(base, root: root)
        let targetParts = (receipt.folder.name + "/" + receipt.token).split(separator: "/").map(String.init)
        // Same-volume exclusive rename preserves the original inode and data protection.
        // Both directory entries are synchronized before the narrowed receipt is returned.
        try LocalDataPathAccess.withParent(root: root, parts: parts) { source, name in
            try LocalDataPathAccess.withParent(root: root, parts: targetParts) { destination, token in
                var state = stat()
                guard fstatat(source, name, &state, AT_SYMLINK_NOFOLLOW) == 0 else { throw LocalDataPathAccess.failure() }
                guard state.st_mode & S_IFMT != S_IFDIR else { throw CocoaError(.fileReadUnknown) }
                guard renameatx_np(source, name, destination, token, UInt32(RENAME_EXCL)) == 0 else {
                    throw LocalDataPathAccess.failure()
                }
                guard fstatat(destination, token, &state, AT_SYMLINK_NOFOLLOW) == 0 else { throw LocalDataPathAccess.failure() }
                if state.st_mode & S_IFMT == S_IFDIR {
                    // Never retain a newly moved directory as a leaf receipt. Restore only without overwriting.
                    _ = renameatx_np(destination, token, source, name, UInt32(RENAME_EXCL))
                    _ = fsync(source)
                    _ = fsync(destination)
                    throw CocoaError(.fileReadUnknown)
                }
                guard fsync(source) == 0, fsync(destination) == 0 else { throw LocalDataPathAccess.failure() }
            }
        }
        return receipt
    }

    /// Legacy releases emitted only direct children of these registered owners, or
    /// a pending stopped-take name directly under Support. Their strings contain no identity.
    func retainLegacy(base: Base, parts: [String]) -> Bool {
        guard let name = parts.last else { return false }
        let parent = ([base.rawValue] + parts.dropLast()).joined(separator: "/")
        let oldOwner: Bool = switch LocalDataFolders.Folder(rawValue: parent) {
        case .recordingCaptures, .recordings, .recordingDeletionStaging, .medicalDocuments,
             .conversationSentPhotos, .mealPhotos, .preservedBeforeRestore, .backupStaging, .backupRestore,
             .speechTranscription, .recordingExports, .mealPhotoExports: true
        default: base == .support && parts.count == 1 && name.hasPrefix(".pending-recording-")
        }
        guard oldOwner else { return false }
        guard let root = roots[base] else { return true }
        do {
            return try LocalDataPathAccess.withParent(root: root, parts: parts) { fd, leaf in
                var state = stat()
                if fstatat(fd, leaf, &state, AT_SYMLINK_NOFOLLOW) == 0 {
                    return true
                }
                return errno != ENOENT
            }
        } catch let error as POSIXError where error.code == .ENOENT { return false }
        catch { return true }
    }

    /// Returns whether this established receipt remains owed. Never recurses.
    func remove(_ receipt: Receipt, override: ((URL) throws -> Void)?) -> Bool {
        guard let root = roots[receipt.base] else { return true }
        let relative = receipt.folder.name + "/" + receipt.token
        let parts = relative.split(separator: "/").map(String.init)
        do {
            return try LocalDataPathAccess.withParent(root: root, parts: parts) { fd, name in
                var state = stat()
                guard fstatat(fd, name, &state, AT_SYMLINK_NOFOLLOW) == 0 else { throw LocalDataPathAccess.failure() }
                guard state.st_mode & S_IFMT != S_IFDIR else { return true }
                if let override {
                    try override(root.appendingPathComponent(relative))
                } else {
                    guard unlinkat(fd, name, 0) == 0 else { throw LocalDataPathAccess.failure() }
                }
                guard fsync(fd) == 0 else { return true }
                if fstatat(fd, name, &state, AT_SYMLINK_NOFOLLOW) == 0 {
                    return true
                }
                return errno != ENOENT
            }
        } catch let error as POSIXError where error.code == .ENOENT { return false }
        catch { return true }
    }
}

/// Every filesystem mutation traverses the same no-follow parent descriptors.
enum LocalDataPathAccess {
    static func failure() -> POSIXError {
        POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
    }

    static func ensureDirectory(root: URL, parts: [String]) throws {
        var fd = open(root.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        guard fd >= 0 else { throw failure() }
        defer { close(fd) }
        for part in parts {
            let made = mkdirat(fd, part, S_IRWXU) == 0
            guard made || errno == EEXIST else { throw failure() }
            let next = openat(fd, part, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
            guard next >= 0 else { throw failure() }
            if made, fsync(fd) != 0 {
                close(next); throw failure()
            }
            close(fd)
            fd = next
        }
    }

    static func withParent<T>(root: URL, parts: [String], _ body: (Int32, String) throws -> T) throws -> T {
        guard let name = parts.last else { throw CocoaError(.fileReadUnknown) }
        var fd = open(root.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        guard fd >= 0 else { throw failure() }
        defer { close(fd) }
        for part in parts.dropLast() {
            let next = openat(fd, part, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
            guard next >= 0 else { throw failure() }
            close(fd)
            fd = next
        }
        return try body(fd, name)
    }
}
