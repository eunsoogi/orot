import CryptoKit
import Foundation

/// Local, secret-free bookkeeping for iCloud backups.
///
/// It caches file digests so unchanged files are not read again, remembers the
/// last committed snapshot to skip a backup when nothing changed, and keeps the
/// account baseline. It never records what the server holds: every run asks the
/// server which blobs exist before uploading or committing, so a lost ledger or
/// a different account cannot make the engine skip a needed upload.
struct ICloudBackupLedger: Codable, Equatable {
    struct Digest: Codable, Equatable {
        let size: Int
        let modified: Double
        let sha256: String
    }

    /// Identifies this app installation; a reinstall starts a new one.
    var deviceInstallID: String
    /// Keyed by `setID/name`.
    var digests: [String: Digest] = [:]
    /// One-way digest of the user record ID of the account that holds this
    /// device's committed snapshots.
    var accountID: String?
    /// An account the user chose to back up to although it differs from
    /// `accountID`. It is kept until a snapshot commits there, so a failed
    /// first backup does not stop the next automatic run again.
    var adoptedAccountID: String?
    var lastSnapshotID: String?
    var lastFingerprint: String?

    init(deviceInstallID: String = UUID().uuidString.lowercased()) {
        self.deviceInstallID = deviceInstallID
    }

    /// A missing or unreadable ledger starts over; that only costs re-reading
    /// files, never a skipped upload.
    static func load(from url: URL) -> ICloudBackupLedger {
        guard let data = try? Data(contentsOf: url),
              let ledger = try? JSONDecoder().decode(ICloudBackupLedger.self, from: data)
        else { return ICloudBackupLedger() }
        return ledger
    }

    func save(to url: URL) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try encoder.encode(self).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        var target = url
        try target.setResourceValues(excluded)
    }

    /// Decides whether a run may back up to `account`. `adopt` records the
    /// user's explicit choice of that account; any other account still stops
    /// with `accountChanged`.
    mutating func admit(account: String, adopt: Bool) throws {
        guard let baseline = accountID, baseline != account else { return }
        if adopt {
            adoptedAccountID = account
        } else if adoptedAccountID != account {
            throw ICloudBackupFailure.accountChanged
        }
    }

    /// Records a snapshot committed to `account`, which becomes the baseline.
    mutating func committed(_ snapshotID: String, fingerprint: String, account: String) {
        accountID = account
        adoptedAccountID = nil
        lastSnapshotID = snapshotID
        lastFingerprint = fingerprint
    }

    /// Returns the plaintext digest of a file, reading it only when its size or
    /// modification time changed since the last read.
    mutating func digest(of entry: BackupFileEntry) throws -> Data {
        let key = "\(entry.setID)/\(entry.name)"
        let modified = entry.modified.timeIntervalSince1970
        if let cached = digests[key], cached.size == entry.size, cached.modified == modified,
           let value = Self.bytes(hex: cached.sha256)
        {
            return value
        }
        let value = try Self.sha256(of: entry.url)
        digests[key] = Digest(size: entry.size, modified: modified, sha256: BackupKeyMaterial.hex(value))
        return value
    }

    /// Drops cached digests of files that are gone.
    mutating func keepDigests(for entries: [BackupFileEntry]) {
        let live = Set(entries.map { "\($0.setID)/\($0.name)" })
        digests = digests.filter { live.contains($0.key) }
    }

    /// After every record was deleted: the digests are listed by deleted file names. The
    /// account baseline stays, so automatic backups go on without a new choice.
    mutating func forgetFiles() {
        digests = [:]
        lastFingerprint = nil
    }

    /// Changes whenever the database file or any backed-up file changes.
    static func fingerprint(database: BackupFileEntry, files: [BackupFileEntry]) -> String {
        var hash = SHA256()
        for entry in [database] + files {
            hash.update(data: Data("\(entry.setID)/\(entry.name)|\(entry.size)|\(entry.modified.timeIntervalSince1970)\n".utf8))
        }
        return BackupKeyMaterial.hex(Data(hash.finalize()))
    }

    static func sha256(of url: URL) throws -> Data {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hash = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
            hash.update(data: chunk)
        }
        return Data(hash.finalize())
    }

    static func bytes(hex: String) -> Data? {
        guard hex.count.isMultiple(of: 2) else { return nil }
        var data = Data(capacity: hex.count / 2)
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2)
            guard let byte = UInt8(hex[index ..< next], radix: 16) else { return nil }
            data.append(byte)
            index = next
        }
        return data
    }
}
