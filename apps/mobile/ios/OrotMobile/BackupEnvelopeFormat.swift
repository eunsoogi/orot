import CryptoKit
import Foundation

/// Failures are deliberately coarse: callers only need to know that a backup
/// file is not trustworthy, never which byte or key detail failed.
enum BackupEnvelopeError: Error, Equatable {
    case invalidHeader
    case unsupportedVersion
    case keyUnavailable
    case authenticationFailed
    case truncated
    case trailingData
    case unreadableSource
    case unwritableDestination
}

/// Header of the version 1 backup envelope.
///
/// Every app-owned iCloud backup file is encrypted on the device before upload.
/// The header binds the file to one backup key (`keyID`) and one logical blob
/// (`blobID`), and carries the per-file data key sealed with the backup key.
/// The serialized header bytes are hashed into every chunk's associated data,
/// so changing any header field invalidates all chunks.
struct BackupEnvelopeHeader: Equatable {
    static let magic = Data("ORBK".utf8)
    static let version: UInt8 = 1
    static let keyIDLength = 16
    static let noncePrefixLength = 4
    /// 12-byte GCM nonce, 32-byte sealed data key and 16-byte tag.
    static let wrappedKeyLength = 60
    static let maximumBlobIDLength = 255
    static let minimumChunkSize = 1
    static let maximumChunkSize = 16 * 1024 * 1024

    let keyID: Data
    let blobID: String
    let wrappedKey: Data
    let chunkSize: Int
    let noncePrefix: Data

    func serialized() throws -> Data {
        let blob = Data(blobID.utf8)
        guard keyID.count == Self.keyIDLength,
              !blob.isEmpty, blob.count <= Self.maximumBlobIDLength,
              wrappedKey.count == Self.wrappedKeyLength,
              (Self.minimumChunkSize ... Self.maximumChunkSize).contains(chunkSize),
              noncePrefix.count == Self.noncePrefixLength
        else { throw BackupEnvelopeError.invalidHeader }
        var data = Self.magic
        data.append(Self.version)
        data.append(keyID)
        data.append(UInt8(blob.count))
        data.append(blob)
        data.append(wrappedKey)
        data.append(contentsOf: BackupEnvelopeBytes.bigEndian(UInt32(chunkSize)))
        data.append(noncePrefix)
        return data
    }

    /// Reads exactly one header from the start of `reader`.
    static func read(from reader: (Int) throws -> Data) throws -> (header: BackupEnvelopeHeader, bytes: Data) {
        var bytes = Data()
        func take(_ count: Int) throws -> Data {
            let value = try reader(count)
            guard value.count == count else { throw BackupEnvelopeError.invalidHeader }
            bytes.append(value)
            return value
        }
        guard try take(magic.count) == magic else { throw BackupEnvelopeError.invalidHeader }
        guard try take(1).first == version else { throw BackupEnvelopeError.unsupportedVersion }
        let keyID = try take(keyIDLength)
        let blobLength = try Int(take(1)[0])
        guard blobLength > 0, let blobID = try String(data: take(blobLength), encoding: .utf8) else {
            throw BackupEnvelopeError.invalidHeader
        }
        let wrappedKey = try take(wrappedKeyLength)
        let chunkSize = try Int(BackupEnvelopeBytes.uint32(take(4)))
        let noncePrefix = try take(noncePrefixLength)
        let header = BackupEnvelopeHeader(
            keyID: keyID,
            blobID: blobID,
            wrappedKey: wrappedKey,
            chunkSize: chunkSize,
            noncePrefix: noncePrefix,
        )
        // Re-serializing rejects out-of-range values and non-canonical encodings.
        guard try header.serialized() == bytes else { throw BackupEnvelopeError.invalidHeader }
        return (header, bytes)
    }

    /// The data key is sealed with the backup key and bound to this blob, so a
    /// wrapped key copied into another file's header does not open.
    static func wrap(dataKey: SymmetricKey, backupKey: SymmetricKey, blobID: String) throws -> Data {
        let raw = dataKey.withUnsafeBytes { Data($0) }
        let sealed = try AES.GCM.seal(raw, using: backupKey, authenticating: wrapContext(blobID))
        guard let combined = sealed.combined, combined.count == wrappedKeyLength else {
            throw BackupEnvelopeError.invalidHeader
        }
        return combined
    }

    func unwrapDataKey(backupKey: SymmetricKey) throws -> SymmetricKey {
        do {
            let box = try AES.GCM.SealedBox(combined: wrappedKey)
            let raw = try AES.GCM.open(box, using: backupKey, authenticating: Self.wrapContext(blobID))
            guard raw.count == 32 else { throw BackupEnvelopeError.authenticationFailed }
            return SymmetricKey(data: raw)
        } catch {
            throw BackupEnvelopeError.authenticationFailed
        }
    }

    private static func wrapContext(_ blobID: String) -> Data {
        Data("orot-backup-data-key-v1".utf8) + Data(blobID.utf8)
    }
}

/// Fixed-width big-endian helpers shared by the header and chunk framing.
enum BackupEnvelopeBytes {
    static func bigEndian(_ value: UInt32) -> [UInt8] {
        [UInt8(value >> 24 & 0xFF), UInt8(value >> 16 & 0xFF), UInt8(value >> 8 & 0xFF), UInt8(value & 0xFF)]
    }

    static func bigEndian(_ value: UInt64) -> [UInt8] {
        (0 ..< 8).reversed().map { UInt8(value >> (UInt64($0) * 8) & 0xFF) }
    }

    static func uint32(_ data: Data) -> UInt32 {
        data.reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
    }
}
