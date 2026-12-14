import Foundation

/// Runs a restore in steps around the JavaScript database import.
///
/// 1. `offers` lists the account's snapshots without downloading anything.
/// 2. `prepare` downloads and checks one snapshot into a restore folder and
///    gives JavaScript the snapshot copy and its key.
/// 3. JavaScript copies it into a new file encrypted with the device database
///    key, at the folder's `restoredName`.
/// 4. `install` places the files and the database without overwriting anything.
///
/// `discard` and every failure remove only the restore folder. The device
/// database key and the backup key are never changed here, and the backup
/// zone is only read, never created.
actor ICloudBackupRestorer {
    static let shared = ICloudBackupRestorer()
    static let preparations = PreparationTasks()

    struct Prepared {
        let token: String
        let directory: ICloudBackupRestoreDirectory
        let manifest: ICloudBackupManifest
    }

    private var prepared: Prepared?
    private var running = false

    func offers(policy: ICloudBackupTransferPolicy) async throws -> [ICloudBackupRestoreOffer] {
        let store = try Self.store()
        let clearance = try await store.clearAccount(policy: policy, zone: .read)
        return try await ICloudBackupRestoreSource.offers(
            remote: ICloudBackupCloudRemote(store: store, clearance: clearance, policy: policy),
            keys: Self.keys(),
        )
    }

    /// Whether the backup key with this hex key ID is on this device, from the
    /// Keychain only. Used while waiting for iCloud Keychain to deliver it.
    static func hasKey(hexKeyID: String) -> Bool {
        let available = (try? keys().availableKeys()) ?? []
        return available.contains { BackupKeyMaterial.hex($0.keyID) == hexKeyID }
    }

    func prepare(snapshotID: String, maxSchemaVersion: Int, policy: ICloudBackupTransferPolicy) async throws -> Prepared {
        try await prepare(
            snapshotID: snapshotID,
            maxSchemaVersion: maxSchemaVersion,
            restoreRoot: { try Paths().restores },
            keys: Self.keys(),
            makeRemote: {
                let store = try Self.store()
                let clearance = try await store.clearAccount(policy: policy, zone: .read)
                return ICloudBackupCloudRemote(store: store, clearance: clearance, policy: policy)
            },
            freeSpace: Self.freeSpace,
        )
    }

    /// Keeps the bridge task's cancellation through account clearance and download.
    func prepare(
        snapshotID: String,
        maxSchemaVersion: Int,
        restoreRoot: () throws -> URL,
        keys: BackupKeyRing,
        makeRemote: () async throws -> ICloudBackupRemote,
        freeSpace: @escaping (URL) -> Int64,
    ) async throws -> Prepared {
        try Task.checkCancellation()
        guard !running else { throw ICloudBackupFailure.retryLater }
        running = true
        defer { running = false }
        let root = try restoreRoot()
        // A restore that was interrupted earlier left only its own folder.
        try? FileManager.default.removeItem(at: root)
        prepared = nil
        let token = UUID().uuidString.lowercased()
        let directory = ICloudBackupRestoreDirectory(root: root.appendingPathComponent(token, isDirectory: true))
        do {
            try directory.create()
            let remote = try await makeRemote()
            try Task.checkCancellation()
            let manifest = try await ICloudBackupRestoreSource.extract(
                snapshotID: snapshotID,
                maxSchemaVersion: maxSchemaVersion,
                remote: remote,
                keys: keys,
                directory: directory,
                freeSpace: { freeSpace(root) },
            )
            let next = Prepared(token: token, directory: directory, manifest: manifest)
            prepared = next
            return next
        } catch {
            directory.remove()
            throw error
        }
    }

    /// The bridge registers the task synchronously, before the actor can start.
    /// A cancel always targets that task. Nothing is carried over to a retry.
    final class PreparationTasks: @unchecked Sendable {
        private let lock = NSLock()
        private var active: Task<Prepared, Error>?

        func start(_ work: @escaping @Sendable () async throws -> Prepared) -> Task<Prepared, Error>? {
            lock.withLock {
                guard active == nil else { return nil }
                let task = Task {
                    defer { lock.withLock { active = nil } }
                    return try await work()
                }
                active = task
                return task
            }
        }

        func cancel() {
            // Task.cancel can call cancellation handlers. Do not hold the lock.
            let task = lock.withLock { active }
            task?.cancel()
        }
    }

    func install(token: String) throws -> ICloudBackupRestoreResult {
        guard !running, let current = prepared, current.token == token else { throw ICloudBackupFailure.failed }
        prepared = nil
        running = true
        defer {
            running = false
            current.directory.remove()
        }
        let paths = try Paths()
        let placement = ICloudBackupRestorePlacement(
            sets: paths.sets,
            database: paths.database,
            preserved: paths.preserved.appendingPathComponent(Self.slotName(Date()), isDirectory: true),
        )
        return try placement.install(current.directory)
    }

    func discard(token: String) {
        guard !running, let current = prepared, current.token == token else { return }
        prepared = nil
        current.directory.remove()
    }

    private static func store() throws -> ICloudBackupStore {
        guard let store = ICloudBackupAvailability.makeStore() else { throw ICloudBackupFailure.unavailableInBuild }
        return store
    }

    private static func keys() -> BackupKeyRing {
        BackupKeyRing(storage: BackupKeychainStorage())
    }

    private static func freeSpace(_ url: URL) -> Int64 {
        let folder = url.deletingLastPathComponent()
        let values = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return values?.volumeAvailableCapacityForImportantUsage ?? 0
    }

    /// `20261209-161700`, in UTC so names sort by time.
    static func slotName(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        return formatter.string(from: date)
    }

    /// App locations; the database path matches op-sqlite's `IOS_LIBRARY_PATH`.
    struct Paths {
        let sets: [BackupFileSet]
        let database: URL
        let restores: URL
        let preserved: URL

        init(fileManager: FileManager = .default) throws {
            let backup = try ICloudBackupRunner.Paths(fileManager: fileManager)
            guard let support = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            else { throw ICloudBackupFailure.failed }
            sets = backup.sets
            database = backup.database
            restores = support.appendingPathComponent("ICloudBackup/Restore", isDirectory: true)
            preserved = support.appendingPathComponent("PreservedBeforeRestore", isDirectory: true)
        }
    }
}
