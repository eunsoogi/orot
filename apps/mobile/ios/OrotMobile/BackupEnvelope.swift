import CryptoKit
import Foundation

/// Digests of one encrypted backup file, used for upload records and restore checks.
struct BackupEnvelopeDigest: Equatable {
    let plainSHA256: Data
    let cipherSHA256: Data
    let cipherSize: Int
}

/// Streams a file into or out of the version 1 backup envelope.
///
/// Files are processed in fixed-size chunks so large recordings never have to
/// fit in memory. Each chunk is sealed with AES-256-GCM under a random per-file
/// data key. The chunk's associated data contains the header hash, the chunk
/// index and a final-chunk flag, so reordering, dropping, truncating or
/// appending chunks fails authentication instead of producing partial data.
/// Neither function overwrites an existing destination, and a failed run removes
/// the partial destination it created.
enum BackupEnvelope {
    static let defaultChunkSize = 4 * 1024 * 1024
    private static let tagLength = 16

    static func encrypt(
        source: URL,
        destination: URL,
        blobID: String,
        backupKey: SymmetricKey,
        keyID: Data,
        chunkSize: Int = defaultChunkSize,
        destinationAttributes: [FileAttributeKey: Any] = [:],
    ) throws -> BackupEnvelopeDigest {
        let dataKey = SymmetricKey(size: .bits256)
        let header = try BackupEnvelopeHeader(
            keyID: keyID,
            blobID: blobID,
            wrappedKey: BackupEnvelopeHeader.wrap(dataKey: dataKey, backupKey: backupKey, blobID: blobID),
            chunkSize: chunkSize,
            noncePrefix: randomBytes(BackupEnvelopeHeader.noncePrefixLength),
        )
        let headerBytes = try header.serialized()
        let headerHash = Data(SHA256.hash(data: headerBytes))
        let input = try openSource(source)
        defer { try? input.close() }
        let output = try BackupEnvelopeOutput(destination, attributes: destinationAttributes)
        do {
            var plainHash = SHA256()
            try output.write(headerBytes)
            var index: UInt64 = 0
            var current = try input.read(upToCount: chunkSize) ?? Data()
            while true {
                let next = current.isEmpty ? Data() : try input.read(upToCount: chunkSize) ?? Data()
                let isFinal = next.isEmpty
                plainHash.update(data: current)
                let box = try AES.GCM.seal(
                    current,
                    using: dataKey,
                    nonce: nonce(header.noncePrefix, index),
                    authenticating: chunkContext(headerHash, index, isFinal),
                )
                var frame = Data([isFinal ? 1 : 0])
                frame.append(contentsOf: BackupEnvelopeBytes.bigEndian(UInt32(box.ciphertext.count)))
                frame.append(box.ciphertext)
                frame.append(box.tag)
                try output.write(frame)
                if isFinal {
                    break
                }
                current = next
                index += 1
            }
            let cipher = try output.finish()
            return BackupEnvelopeDigest(
                plainSHA256: Data(plainHash.finalize()),
                cipherSHA256: cipher.sha256,
                cipherSize: cipher.size,
            )
        } catch {
            output.discard()
            throw error
        }
    }

    /// Decrypts an envelope whose blob identity must equal `expectedBlobID`.
    /// `backupKey` returns the key for a header key ID, or nil when this device
    /// does not hold it; a missing key is reported separately from tampering.
    static func decrypt(
        source: URL,
        destination: URL,
        expectedBlobID: String,
        destinationAttributes: [FileAttributeKey: Any] = [:],
        backupKey: (Data) throws -> SymmetricKey?,
    ) throws -> Data {
        let input = try openSource(source)
        defer { try? input.close() }
        let (header, headerBytes) = try BackupEnvelopeHeader.read { count in
            try input.read(upToCount: count) ?? Data()
        }
        guard header.blobID == expectedBlobID else { throw BackupEnvelopeError.authenticationFailed }
        guard let key = try backupKey(header.keyID) else { throw BackupEnvelopeError.keyUnavailable }
        let dataKey = try header.unwrapDataKey(backupKey: key)
        let headerHash = Data(SHA256.hash(data: headerBytes))
        let output = try BackupEnvelopeOutput(destination, attributes: destinationAttributes)
        do {
            var plainHash = SHA256()
            var index: UInt64 = 0
            while true {
                let prefix = try input.read(upToCount: 5) ?? Data()
                guard prefix.count == 5, let flag = prefix.first else { throw BackupEnvelopeError.truncated }
                // Only 0 (more chunks) and 1 (final chunk) are ever written.
                guard flag <= 1 else { throw BackupEnvelopeError.authenticationFailed }
                let length = Int(BackupEnvelopeBytes.uint32(prefix.dropFirst()))
                guard length <= header.chunkSize else { throw BackupEnvelopeError.authenticationFailed }
                let body = try input.read(upToCount: length + tagLength) ?? Data()
                guard body.count == length + tagLength else { throw BackupEnvelopeError.truncated }
                let plain: Data
                do {
                    let box = try AES.GCM.SealedBox(
                        nonce: nonce(header.noncePrefix, index),
                        ciphertext: body.prefix(length),
                        tag: body.suffix(tagLength),
                    )
                    plain = try AES.GCM.open(box, using: dataKey, authenticating: chunkContext(headerHash, index, flag == 1))
                } catch {
                    throw BackupEnvelopeError.authenticationFailed
                }
                plainHash.update(data: plain)
                try output.write(plain)
                if flag == 1 {
                    break
                }
                index += 1
            }
            guard try (input.read(upToCount: 1) ?? Data()).isEmpty else { throw BackupEnvelopeError.trailingData }
            _ = try output.finish()
            return Data(plainHash.finalize())
        } catch {
            output.discard()
            throw error
        }
    }

    private static func openSource(_ url: URL) throws -> FileHandle {
        do {
            return try FileHandle(forReadingFrom: url)
        } catch {
            throw BackupEnvelopeError.unreadableSource
        }
    }

    private static func nonce(_ prefix: Data, _ index: UInt64) throws -> AES.GCM.Nonce {
        try AES.GCM.Nonce(data: prefix + Data(BackupEnvelopeBytes.bigEndian(index)))
    }

    private static func chunkContext(_ headerHash: Data, _ index: UInt64, _ isFinal: Bool) -> Data {
        headerHash + Data(BackupEnvelopeBytes.bigEndian(index)) + Data([isFinal ? 1 : 0])
    }

    static func randomBytes(_ count: Int) -> Data {
        SymmetricKey(size: SymmetricKeySize(bitCount: count * 8)).withUnsafeBytes { Data($0) }
    }
}

/// Creates a new destination file, hashes what is written, and removes the
/// partial file when the caller discards it.
private final class BackupEnvelopeOutput {
    private let url: URL
    private let handle: FileHandle
    private var hash = SHA256()
    private var size = 0

    init(_ url: URL, attributes: [FileAttributeKey: Any]) throws {
        // O_EXCL refuses an existing path in the same call that creates the
        // file, so restore and staging can never replace data.
        let descriptor = open(url.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
        guard descriptor >= 0 else { throw BackupEnvelopeError.unwritableDestination }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        if !attributes.isEmpty {
            do {
                try FileManager.default.setAttributes(attributes, ofItemAtPath: url.path)
            } catch {
                try? handle.close()
                try? FileManager.default.removeItem(at: url)
                throw BackupEnvelopeError.unwritableDestination
            }
        }
        self.url = url
        self.handle = handle
    }

    func write(_ data: Data) throws {
        do {
            try handle.write(contentsOf: data)
        } catch {
            throw BackupEnvelopeError.unwritableDestination
        }
        hash.update(data: data)
        size += data.count
    }

    func finish() throws -> (sha256: Data, size: Int) {
        do {
            try handle.synchronize()
            try handle.close()
        } catch {
            throw BackupEnvelopeError.unwritableDestination
        }
        return (Data(hash.finalize()), size)
    }

    func discard() {
        try? handle.close()
        try? FileManager.default.removeItem(at: url)
    }
}
