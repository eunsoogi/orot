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

    private enum Ownership { case capturing, stopped }
    private var owners: [String: Ownership] = [:]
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
        lock.withLock { available }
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
        guard claim(url, as: .capturing) else {
            throw RecordingFileSecurityError.directoryUnavailable
        }
        return url
    }

    func protectOpen(_ url: URL, synthetic: Bool = false) throws {
        guard owner(of: url) == .capturing else { throw RecordingFileSecurityError.invalidIdentifier }
        try exclude(url)
        try apply(.completeUnlessOpen, to: url, synthetic: synthetic)
    }

    /// Only an explicit Stop writes a receipt. It lives next to the audio, inside
    /// the backup-excluded directory. Unfinished takes never become save requests.
    struct Stop: Codable {
        let startedAt: Date
        let completedAt: Date
        let durationMs: Int
        let synthetic: Bool
    }

    func stageStop(_ stop: Stop, at url: URL) throws {
        guard owner(of: url) != nil, isAvailable else { throw RecordingFileSecurityError.directoryUnavailable }
        // Keep the claim for manual retry, but let unlock repair protection once the writer is closed.
        defer { lock.withLock { owners[url.lastPathComponent] = .stopped } }
        let marker = url.appendingPathExtension("stopped")
        try JSONEncoder().encode(stop).write(to: marker, options: [.atomic, .completeFileProtection])
        try apply(.complete, to: marker, synthetic: stop.synthetic)
        try restoreStagedFile(url)
        try apply(.complete, to: url, synthetic: stop.synthetic)
    }

    /// Claim a previously stopped take once, without activating the microphone.
    /// A detached receipt cannot select an arbitrary path or re-publish a completed file.
    func takePendingStop() -> (url: URL, stop: Stop)? {
        guard isAvailable, let folder = try? captureDirectory(),
              let entries = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        else { return nil }
        for marker in entries where marker.pathExtension == "stopped" {
            let url = marker.deletingPathExtension()
            guard ["m4a", "caf"].contains(url.pathExtension),
                  UUID(uuidString: url.deletingPathExtension().lastPathComponent) != nil,
                  owner(of: url) == nil, (try? restoreStagedFile(url)) != nil,
                  [marker, url].allSatisfy({ file in
                      let flags = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
                      return flags?.isRegularFile == true && flags?.isSymbolicLink == false
                  }), let data = try? Data(contentsOf: marker),
                  let stop = try? JSONDecoder().decode(Stop.self, from: data),
                  stop.durationMs >= 0, (try? apply(.complete, to: url, synthetic: stop.synthetic)) != nil
            else { continue }
            if claim(url, as: .stopped) {
                return (url, stop)
            }
        }
        return nil
    }

    /// The capture directory's backup exclusion is inherited. Only after Stop
    /// may a closed, fully protected file leave it for a same-volume staging
    /// path. The iCloud registry sees the final move only after both checks.
    func finish(_ url: URL, synthetic: Bool = false) throws -> (url: URL, protection: String) {
        guard owner(of: url) != nil else { throw RecordingFileSecurityError.invalidIdentifier }
        guard isAvailable else { throw RecordingFileSecurityError.directoryUnavailable }
        try apply(.complete, to: url, synthetic: synthetic)
        let destination = try RecordingFileSecurity.fileURL(
            id: url.deletingPathExtension().lastPathComponent,
            extension: url.pathExtension,
            allowUnverifiedProtectionForSimulator: synthetic,
        )
        let staged = stagingURL(url)
        try FileManager.default.moveItem(at: url, to: staged)
        let result: (protection: String, excludedFromBackup: Bool)
        do {
            result = try RecordingFileSecurity.protect(staged, allowUnverifiedProtectionForSimulator: synthetic)
            guard isAvailable else { throw RecordingFileSecurityError.directoryUnavailable }
            try FileManager.default.moveItem(at: staged, to: destination)
        } catch {
            try? restoreStagedFile(url)
            throw error
        }
        try? FileManager.default.removeItem(at: url.appendingPathExtension("stopped"))
        release(url)
        return (destination, result.protection)
    }

    private func stagingURL(_ url: URL) -> URL {
        url.deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(".pending-recording-\(url.lastPathComponent)")
    }

    /// A lock or process exit can interrupt the rollback. A Stop receipt binds
    /// the only path that may be recovered on the next unlocked retry.
    private func restoreStagedFile(_ url: URL) throws {
        let staged = stagingURL(url)
        let manager = FileManager.default
        guard !manager.fileExists(atPath: url.path), manager.fileExists(atPath: staged.path) else { return }
        let flags = try staged.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
        guard flags.isRegularFile == true, flags.isSymbolicLink == false else { throw RecordingFileSecurityError.invalidIdentifier }
        try manager.moveItem(at: staged, to: url)
        try exclude(url)
    }

    func abandon(_ url: URL) {
        guard owner(of: url) != nil else { return }
        release(url)
        whenAvailable { self.schedule { self.recover() } }
    }

    private func release(_ url: URL) {
        lock.withLock { owners[url.lastPathComponent] = nil }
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
                  owner(of: url) != .capturing else { continue }
            try? apply(.complete, to: url)
        }
    }

    private func captureDirectory() throws -> URL {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            throw RecordingFileSecurityError.directoryUnavailable
        }
        return support.appendingPathComponent("RecordingCaptures", isDirectory: true)
    }

    private func claim(_ url: URL, as owner: Ownership) -> Bool {
        lock.withLock {
            guard available, owners[url.lastPathComponent] == nil else { return false }
            owners[url.lastPathComponent] = owner
            return true
        }
    }

    private func owner(of url: URL) -> Ownership? {
        guard url.deletingLastPathComponent().lastPathComponent == "RecordingCaptures" else { return nil }
        return lock.withLock { owners[url.lastPathComponent] }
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
