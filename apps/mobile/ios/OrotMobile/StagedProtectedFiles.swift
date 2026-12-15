import Foundation

/// One file kind of a staged store, named `<uuid><suffix>`.
struct ProtectedFileVariant: Equatable {
    let suffix: String
    let excludedFromBackup: Bool
    /// Rebuilt from another variant: a staged copy that meets a newer permanent copy on
    /// restore is dropped instead of failing, and the file may be absent at any time.
    let derived: Bool
}

/// On-disk name rules shared by the staged stores. They never change, because files
/// written by earlier versions must still be found.
enum ProtectedFileNames {
    static let pendingPrefix = ".pending-delete-"
    static let recoveryPrefix = ".recovery-"

    /// Lowercase identifier of `<uuid><suffix>`. Longer suffixes are tried first, so
    /// `<uuid>.thumb.jpg` never reads as an unknown `.jpg` name. `ignoringCase` also
    /// accepts an upper-case suffix such as `.PDF`.
    static func identity(_ name: String, suffixes: [String], ignoringCase: Bool = false) -> String? {
        let matches: (String) -> Bool = { suffix in
            ignoringCase ? name.suffix(suffix.count).lowercased() == suffix.lowercased() : name.hasSuffix(suffix)
        }
        for suffix in suffixes.sorted(by: { $0.count > $1.count }) where matches(suffix) {
            return UUID(uuidString: String(name.dropLast(suffix.count)))?.uuidString.lowercased()
        }
        return nil
    }
}

/// Two-phase deletion over a protected compartment. Every variant of an identifier
/// follows every phase: `stage` hides the files behind the pending prefix so the app can
/// offer undo, `restore` returns them, `commit` removes them once their database rows are
/// gone, `discard` removes everything after a failed save, and `reconcile` recovers
/// from a crash at the next launch. Only the files of the given identifier are touched.
struct StagedProtectedFiles<Failure: ProtectedFileFailure> {
    /// Store-specific behavior kept as parameters, so no store copies the lifecycle.
    /// The defaults are the meal photo behavior.
    struct Options {
        /// `restore` moves a file back to its pending name when its protection or backup
        /// flag cannot be verified, so it never stays under its permanent name unverified;
        /// the next `reconcile` tries again.
        var restoreRollsBackUnverifiedFile = false
        /// A failed move that is not a store failure is rethrown as it is instead of
        /// becoming `cleanupFailed`, because a bridge maps the two to different codes.
        var rethrowsMoveErrors = false
        /// Names whose suffix differs only in case belong to the store.
        var suffixesIgnoreCase = false
    }

    let storage: ProtectedFileDirectory<Failure>
    /// Variants in the order every phase visits them.
    let variants: [ProtectedFileVariant]
    var options = Options()

    func fileURL(_ identifier: String, _ variant: ProtectedFileVariant) throws -> URL {
        try storage.prepared().appendingPathComponent(identifier + variant.suffix)
    }

    func pendingURL(_ identifier: String, _ variant: ProtectedFileVariant) throws -> URL {
        try storage.prepared().appendingPathComponent(ProtectedFileNames.pendingPrefix + identifier + variant.suffix)
    }

    func identity(_ name: String) -> String? {
        ProtectedFileNames.identity(name, suffixes: variants.map(\.suffix), ignoringCase: options.suffixesIgnoreCase)
    }

    func stage(_ identifier: String) throws {
        let id = try storage.normalizedIdentifier(identifier)
        var moved: [(pending: URL, original: URL, variant: ProtectedFileVariant)] = []
        do {
            for variant in variants {
                let original = try fileURL(id, variant)
                guard storage.fileManager.fileExists(atPath: original.path) else { continue }
                let pending = try pendingURL(id, variant)
                guard !storage.fileManager.fileExists(atPath: pending.path) else { throw Failure.cleanupFailed }
                try storage.fileManager.moveItem(at: original, to: pending)
                moved.append((pending, original, variant))
                try storage.protect(pending, excludedFromBackup: variant.excludedFromBackup)
            }
        } catch {
            for item in moved.reversed() {
                try? storage.fileManager.moveItem(at: item.pending, to: item.original)
                try? storage.protect(item.original, excludedFromBackup: item.variant.excludedFromBackup)
            }
            throw error is Failure || options.rethrowsMoveErrors ? error : Failure.cleanupFailed
        }
    }

    /// Undo without replacing any permanent file.
    func restore(_ identifier: String) throws {
        let id = try storage.normalizedIdentifier(identifier)
        for variant in variants {
            let pending = try pendingURL(id, variant)
            guard storage.fileManager.fileExists(atPath: pending.path) else { continue }
            let original = try fileURL(id, variant)
            if variant.derived, storage.fileManager.fileExists(atPath: original.path) {
                try storage.removeIfPresent(pending)
                continue
            }
            guard !storage.fileManager.fileExists(atPath: original.path) else { throw Failure.cleanupFailed }
            do {
                try storage.fileManager.moveItem(at: pending, to: original)
            } catch {
                throw options.rethrowsMoveErrors ? error : Failure.cleanupFailed
            }
            do {
                try storage.protect(original, excludedFromBackup: variant.excludedFromBackup)
            } catch {
                if options.restoreRollsBackUnverifiedFile {
                    try? storage.fileManager.moveItem(at: original, to: pending)
                }
                throw error
            }
        }
    }

    func commit(_ identifier: String) throws {
        let id = try storage.normalizedIdentifier(identifier)
        try variants.map { try pendingURL(id, $0) }.forEach(storage.removeIfPresent)
    }

    func discard(_ identifier: String) throws {
        let id = try storage.normalizedIdentifier(identifier)
        for variant in variants {
            try storage.removeIfPresent(fileURL(id, variant))
            try storage.removeIfPresent(pendingURL(id, variant))
        }
    }

    /// Staged files of retained rows are restored (an unfinished deletion never committed
    /// its rows); staged or permanent files without a retained row and interrupted recovery
    /// copies are removed. Unrecognized names are left alone. A failed restore does not stop
    /// the others; the first failure is reported after the pass.
    func reconcile(retainedIDs: [String]) throws {
        let retained = try Set(retainedIDs.map(storage.normalizedIdentifier))
        let entries = try storage.fileManager.contentsOfDirectory(
            at: storage.prepared(),
            includingPropertiesForKeys: [.isRegularFileKey],
            options: [],
        )
        var restoreIDs = Set<String>()
        for entry in entries {
            let name = entry.lastPathComponent
            if name.hasPrefix(ProtectedFileNames.recoveryPrefix) {
                try storage.removeIfPresent(entry)
            } else if name.hasPrefix(ProtectedFileNames.pendingPrefix) {
                guard let id = identity(String(name.dropFirst(ProtectedFileNames.pendingPrefix.count))) else { continue }
                if retained.contains(id) {
                    restoreIDs.insert(id)
                } else {
                    try storage.removeIfPresent(entry)
                }
            } else if let id = identity(name), !retained.contains(id) {
                try storage.removeIfPresent(entry)
            }
        }
        var firstRestoreError: Error?
        for id in restoreIDs.sorted() {
            do {
                try restore(id)
            } catch {
                if firstRestoreError == nil {
                    firstRestoreError = error
                }
            }
        }
        if let firstRestoreError {
            throw firstRestoreError
        }
    }
}
