import CryptoKit
import Foundation

enum ICloudBackupManifestError: Error, Equatable {
    /// Written by a newer app version with a manifest layout this one cannot read.
    case unsupportedVersion
    case invalidContent
}

/// The encrypted table of contents of one snapshot.
///
/// The manifest travels only inside an `ORBK1` envelope, so it may hold file
/// names and the per-snapshot database key. The server sees blob IDs, which are
/// keyed digests and reveal neither names nor contents.
struct ICloudBackupManifest: Codable, Equatable {
    static let currentVersion = 1

    struct Database: Codable, Equatable {
        let blobID: String
        let plainSHA256: String
        let size: Int
        /// The random key of this database snapshot. The device database key is
        /// never part of a backup; restore re-encrypts with the device's key.
        let snapshotKey: String
    }

    struct File: Codable, Equatable {
        let setID: String
        let name: String
        let blobID: String
        let plainSHA256: String
        let size: Int
    }

    let version: Int
    let snapshotID: String
    let createdAt: Date
    let schemaVersion: Int
    let deviceInstallID: String
    let database: Database
    /// Sorted by set and name, so equal contents encode equally.
    let files: [File]

    var blobIDs: Set<String> {
        Set(files.map(\.blobID) + [database.blobID])
    }

    func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        encoder.dateEncodingStrategy = .millisecondsSince1970
        return try encoder.encode(self)
    }

    /// Decodes and validates a manifest. Names that could leave their set's
    /// directory, duplicate entries and unknown versions are rejected.
    static func decode(_ data: Data) throws -> ICloudBackupManifest {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        // The version is read on its own first, so a newer layout is reported
        // as newer and not as damaged.
        guard let version = try? decoder.decode(Versioned.self, from: data).version else {
            throw ICloudBackupManifestError.invalidContent
        }
        guard version <= currentVersion else { throw ICloudBackupManifestError.unsupportedVersion }
        guard version == currentVersion else { throw ICloudBackupManifestError.invalidContent }
        let manifest: ICloudBackupManifest
        do {
            manifest = try decoder.decode(ICloudBackupManifest.self, from: data)
        } catch {
            throw ICloudBackupManifestError.invalidContent
        }
        let names = manifest.files.map { "\($0.setID)/\($0.name)" }
        guard Set(names).count == names.count,
              manifest.schemaVersion >= 0,
              manifest.database.size >= 0,
              manifest.files.allSatisfy({ isSafeName($0.name) && isSafeName($0.setID) && $0.size >= 0 })
        else { throw ICloudBackupManifestError.invalidContent }
        return manifest
    }

    private struct Versioned: Decodable {
        let version: Int
    }

    static func isSafeName(_ name: String) -> Bool {
        !name.isEmpty && !name.hasPrefix(".") && !name.contains("/") && name.utf8.count <= 255
    }
}

/// Record and blob identifiers of one backup.
enum ICloudBackupNames {
    static func snapshotID(_ uuid: UUID = UUID()) -> String {
        "snap-\(uuid.uuidString.lowercased())"
    }

    static func databaseBlobID(snapshotID: String) -> String {
        "db-\(snapshotID)"
    }

    static func manifestBlobID(snapshotID: String) -> String {
        "manifest-\(snapshotID)"
    }

    /// A file blob is named by a keyed digest of its contents, so identical
    /// files are stored once and the server cannot test guesses about contents.
    /// The digest key is derived from the backup key, so blobs written with
    /// different backup keys never share a name.
    static func fileBlobID(plainSHA256: Data, backupKey: SymmetricKey) -> String {
        let nameKey = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: backupKey,
            info: Data("orot-backup-blob-name-v1".utf8),
            outputByteCount: 32,
        )
        let code = HMAC<SHA256>.authenticationCode(for: plainSHA256, using: nameKey)
        return "f-" + BackupKeyMaterial.hex(Data(code).prefix(20))
    }
}
