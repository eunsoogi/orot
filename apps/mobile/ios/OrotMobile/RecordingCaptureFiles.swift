import Foundation

/// The recorder owns its file from reservation through close, including while paused.
/// Saved-file scans and both backup paths see only the separate Recordings directory.
/// The lock protects ownership and availability, never file I/O or a client callback.
final class RecordingCaptureFiles: @unchecked Sendable {
    static let shared = RecordingCaptureFiles()

    private let lock = NSLock()
    private let schedule: (@escaping @Sendable () -> Void) -> Void

    init(schedule: @escaping (@escaping @Sendable () -> Void) -> Void = { work in
        DispatchQueue.global(qos: .utility).async(execute: work)
    }) {
        self.schedule = schedule
    }

    private var live = Set<String>()
    private var moved = Set<String>()
    private var available = false
    private var waiting: [() -> Void] = []

    func setAvailable(_ value: Bool) {
        lock.lock()
        available = value
        let pending = value ? waiting : []
        if value {
            waiting.removeAll()
        }
        lock.unlock()
        guard value else { return }
        pending.forEach { $0() }
        schedule { self.recover() }
    }

    /// Only an explicit Stop waits for unlock. Locking never changes a recorder's state.
    func whenAvailable(_ action: @escaping () -> Void) {
        lock.lock()
        let ready = available
        if !ready {
            waiting.append(action)
        }
        lock.unlock()
        if ready {
            action()
        }
    }

    var isAvailable: Bool {
        lock.lock()
        defer { lock.unlock() }
        return available
    }

    func reserve(id: String, extension ext: String) throws -> URL {
        guard UUID(uuidString: id) != nil, ["caf", "m4a"].contains(ext) else {
            throw RecordingFileSecurityError.invalidIdentifier
        }
        guard isAvailable else { throw RecordingFileSecurityError.directoryUnavailable }
        let directory = try captureDirectory()
        try FileManager.default.createDirectory(
            at: directory,
            withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.complete],
        )
        try exclude(directory)
        let url = directory.appendingPathComponent("\(id).\(ext)")
        guard !FileManager.default.fileExists(atPath: url.path) else {
            throw RecordingFileSecurityError.invalidIdentifier
        }
        lock.lock()
        defer { lock.unlock() }
        guard available, live.insert(url.lastPathComponent).inserted else {
            throw RecordingFileSecurityError.directoryUnavailable
        }
        return url
    }

    func protectOpen(_ url: URL, synthetic: Bool = false) throws {
        guard owns(url) else { throw RecordingFileSecurityError.invalidIdentifier }
        try exclude(url)
        try apply(.completeUnlessOpen, to: url, synthetic: synthetic)
    }

    /// Never publish a partial file. Tighten and verify protection before the same-volume move.
    func finish(_ url: URL, synthetic: Bool = false) throws -> (url: URL, protection: String) {
        guard owns(url) else { throw RecordingFileSecurityError.invalidIdentifier }
        guard isAvailable else { throw RecordingFileSecurityError.directoryUnavailable }
        let destination = try RecordingFileSecurity.fileURL(
            id: url.deletingPathExtension().lastPathComponent,
            extension: url.pathExtension,
            allowUnverifiedProtectionForSimulator: synthetic,
        )
        // The staging directory is excluded as a whole. Re-enable backup only
        // after moving the closed, fully protected file out of that directory.
        if !hasMoved(url) {
            try apply(.complete, to: url, synthetic: synthetic)
            try FileManager.default.moveItem(at: url, to: destination)
            lock.lock()
            moved.insert(url.lastPathComponent)
            lock.unlock()
        }
        let result = try RecordingFileSecurity.protect(destination, allowUnverifiedProtectionForSimulator: synthetic)
        release(url)
        return (destination, result.protection)
    }

    func abandon(_ url: URL) {
        guard owns(url) else { return }
        release(url)
        whenAvailable { self.schedule { self.recover() } }
    }

    private func release(_ url: URL) {
        lock.lock()
        live.remove(url.lastPathComponent)
        moved.remove(url.lastPathComponent)
        lock.unlock()
    }

    /// A previous process may have ended before Stop or while waiting for unlock.
    /// These files remain excluded, with no invented completion or automatic restart.
    func recover() {
        guard isAvailable, let directory = try? captureDirectory(),
              let files = try? FileManager.default.contentsOfDirectory(
                  at: directory,
                  includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey],
              )
        else { return }
        for url in files {
            guard isAvailable else { return }
            guard ["caf", "m4a"].contains(url.pathExtension),
                  UUID(uuidString: url.deletingPathExtension().lastPathComponent) != nil,
                  let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
                  values.isRegularFile == true, values.isSymbolicLink == false,
                  !owns(url) else { continue }
            try? apply(.complete, to: url)
        }
    }

    private func captureDirectory() throws -> URL {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            throw RecordingFileSecurityError.directoryUnavailable
        }
        return support.appendingPathComponent("RecordingCaptures", isDirectory: true)
    }

    private func hasMoved(_ url: URL) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return moved.contains(url.lastPathComponent)
    }

    private func owns(_ url: URL) -> Bool {
        guard url.deletingLastPathComponent().lastPathComponent == "RecordingCaptures" else { return false }
        lock.lock()
        defer { lock.unlock() }
        return live.contains(url.lastPathComponent)
    }

    private func exclude(_ url: URL) throws {
        var target = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try target.setResourceValues(values)
        let fresh = URL(fileURLWithPath: url.path)
        guard try fresh.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true else {
            throw RecordingFileSecurityError.backupEligibilityNotApplied
        }
    }

    private func apply(_ level: FileProtectionType, to url: URL, synthetic: Bool = false) throws {
        let manager = FileManager.default
        try manager.setAttributes([.protectionKey: level], ofItemAtPath: url.path)
        let actual = try manager.attributesOfItem(atPath: url.path)[.protectionKey] as? FileProtectionType
        #if DEBUG && targetEnvironment(simulator)
            if synthetic {
                return
            }
        #endif
        guard actual == level else { throw RecordingFileSecurityError.protectionNotApplied }
    }
}
