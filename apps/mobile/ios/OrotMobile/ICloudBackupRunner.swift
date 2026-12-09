import Foundation

/// Runs app backups in two steps around the JavaScript database export.
///
/// 1. `prepare` checks the account, skips the run when nothing changed since the
///    last committed snapshot that is still on the server, and otherwise gives
///    JavaScript a staging path and a random snapshot key for `sqlcipher_export`.
/// 2. `run` checks the account again and hands the exported file to the engine.
///
/// Only one run is active at a time. The snapshot key stays in memory only
/// until the run ends; it reaches iCloud only inside the encrypted manifest.
actor ICloudBackupRunner {
    static let shared = ICloudBackupRunner()

    struct Prepared {
        let token: String
        let snapshot: URL
        let snapshotKey: String
        let fingerprint: String
    }

    private var prepared: Prepared?
    private var running = false

    /// Returns nil when the last committed snapshot is current. Stops with
    /// `accountChanged` before any export when this device last backed up to
    /// another account and the user has not chosen the current one.
    func prepare(policy: ICloudBackupTransferPolicy, adoptAccount: Bool) async throws -> Prepared? {
        guard !running else { throw ICloudBackupFailure.retryLater }
        let paths = try Paths()
        let store = try Self.store()
        let clearance = try await store.clearAccount(policy: policy, zone: .write)
        var ledger = ICloudBackupLedger.load(from: paths.ledger)
        try ledger.admit(account: clearance.accountID, adopt: adoptAccount)
        if adoptAccount {
            try? ledger.save(to: paths.ledger)
        }
        let fingerprint = try ICloudBackupLedger.fingerprint(
            database: paths.databaseEntry(),
            files: paths.sets.flatMap { try $0.files() },
        )
        if let last = ledger.lastSnapshotID, ledger.lastFingerprint == fingerprint, ledger.accountID == clearance.accountID {
            let id = ICloudBackupRecords.snapshotRecordID(last)
            if try await store.fetch([id], desiredKeys: ["createdAt"], policy: policy, clearance: clearance)[id] != nil {
                return nil
            }
        }
        try paths.staging.reset()
        let next = Prepared(
            token: UUID().uuidString.lowercased(),
            snapshot: paths.staging.directory.appendingPathComponent("database-snapshot.db"),
            snapshotKey: BackupKeyMaterial.hex(BackupEnvelope.randomBytes(32)),
            fingerprint: fingerprint,
        )
        prepared = next
        return next
    }

    func run(
        token: String,
        schemaVersion: Int,
        policy: ICloudBackupTransferPolicy,
        deviceLabel: String,
        adoptAccount: Bool,
    ) async throws -> ICloudBackupRunResult {
        guard !running, let current = prepared, current.token == token else { throw ICloudBackupFailure.failed }
        prepared = nil
        running = true
        defer { running = false }
        let paths = try Paths()
        // The exported copy is removed however the run ends, including when
        // the account check fails before the engine starts.
        defer { paths.staging.clear() }
        guard FileManager.default.fileExists(atPath: current.snapshot.path) else { throw ICloudBackupFailure.failed }
        let store = try Self.store()
        let clearance = try await store.clearAccount(policy: policy, zone: .write)
        let engine = ICloudBackupEngine(
            remote: ICloudBackupCloudRemote(store: store, clearance: clearance, policy: policy),
            keys: BackupKeyRing(storage: BackupKeychainStorage()),
            sets: paths.sets,
            staging: paths.staging,
            ledgerURL: paths.ledger,
            deviceLabel: deviceLabel,
        )
        let database = ICloudBackupDatabaseSnapshot(
            url: current.snapshot, snapshotKey: current.snapshotKey, schemaVersion: schemaVersion, fingerprint: current.fingerprint,
        )
        return try await engine.run(database, adoptAccount: adoptAccount)
    }

    /// The account state for status display, without starting a backup:
    /// `available`, `accountChanged`, or the account's failure code. Called
    /// when iCloud reports an account change and when the app returns to the
    /// foreground, because that notification arrives only while it runs.
    func accountState(policy: ICloudBackupTransferPolicy) async -> String {
        do {
            // Read only: a status check never brings back a zone the user removed.
            let clearance = try await Self.store().clearAccount(policy: policy, zone: .read)
            var ledger = try ICloudBackupLedger.load(from: Paths().ledger)
            try ledger.admit(account: clearance.accountID, adopt: false)
            return "available"
        } catch {
            return ICloudBackupStoreError(error).failure.rawValue
        }
    }

    /// Whether the database or a backed-up file differs from the last
    /// committed snapshot, from sizes and dates only. No CloudKit request, so
    /// it works offline; an unreadable state counts as changed.
    nonisolated static func hasPendingChanges() -> Bool {
        guard let paths = try? Paths() else { return true }
        let ledger = ICloudBackupLedger.load(from: paths.ledger)
        guard ledger.lastSnapshotID != nil, let last = ledger.lastFingerprint,
              let current = try? ICloudBackupLedger.fingerprint(
                  database: paths.databaseEntry(), files: paths.sets.flatMap { try $0.files() },
              )
        else { return true }
        return current != last
    }

    func discard(token: String) throws {
        guard let current = prepared, current.token == token, !running else { return }
        prepared = nil
        try Paths().staging.clear()
    }

    private static func store() throws -> ICloudBackupStore {
        guard let store = ICloudBackupAvailability.makeStore() else { throw ICloudBackupFailure.unavailableInBuild }
        return store
    }

    /// App locations. The database path matches op-sqlite's `IOS_LIBRARY_PATH`.
    struct Paths {
        static let databaseName = "orot-secure.db"

        let sets: [BackupFileSet]
        let staging: ICloudBackupStaging
        let ledger: URL
        let database: URL

        init(fileManager: FileManager = .default) throws {
            guard let support = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
                  let library = fileManager.urls(for: .libraryDirectory, in: .userDomainMask).first
            else { throw ICloudBackupFailure.failed }
            let root = support.appendingPathComponent("ICloudBackup", isDirectory: true)
            sets = ICloudBackupFileSets.registered(applicationSupport: support)
            staging = ICloudBackupStaging(directory: root.appendingPathComponent("Staging", isDirectory: true))
            ledger = root.appendingPathComponent("ledger.json")
            database = library.appendingPathComponent(Self.databaseName)
        }

        func databaseEntry() throws -> BackupFileEntry {
            let values = try database.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
            return BackupFileEntry(
                setID: "database", name: Self.databaseName, url: database,
                size: values.fileSize ?? 0, modified: values.contentModificationDate ?? .distantPast,
            )
        }
    }
}
