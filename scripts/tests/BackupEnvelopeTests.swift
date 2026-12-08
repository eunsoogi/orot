import CryptoKit
@testable import NativeSwiftRegressions
import XCTest

/// Shipping backup envelope with synthetic bytes: every accepted file decrypts
/// to the original, and every altered, truncated, extended or misattributed
/// file fails without leaving a partial plaintext behind.
final class BackupEnvelopeTests: XCTestCase {
    private var directory: URL!
    private let key = SymmetricKey(size: .bits256)
    private let keyID = Data(repeating: 7, count: 16)
    private let chunk = 16

    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: directory)
    }

    private func url(_ name: String) -> URL {
        directory.appendingPathComponent(name)
    }

    private func seal(_ plain: Data, blob: String = "file-a") throws -> (URL, BackupEnvelopeDigest) {
        let source = url("plain-\(UUID().uuidString)")
        try plain.write(to: source)
        let sealed = url("sealed-\(UUID().uuidString)")
        let digest = try BackupEnvelope.encrypt(
            source: source, destination: sealed, blobID: blob, backupKey: key, keyID: keyID, chunkSize: chunk,
        )
        return (sealed, digest)
    }

    private func open(_ sealed: URL, blob: String = "file-a", key: SymmetricKey? = nil) throws -> Data {
        let output = url("opened-\(UUID().uuidString)")
        do {
            let hash = try BackupEnvelope.decrypt(source: sealed, destination: output, expectedBlobID: blob) { id in
                id == self.keyID ? (key ?? self.key) : nil
            }
            let plain = try Data(contentsOf: output)
            XCTAssertEqual(hash, Data(SHA256.hash(data: plain)))
            return plain
        } catch {
            XCTAssertFalse(FileManager.default.fileExists(atPath: output.path), "partial plaintext must be removed")
            throw error
        }
    }

    private func assertFails(_ expected: BackupEnvelopeError, _ body: () throws -> Data, line: UInt = #line) {
        XCTAssertThrowsError(try body(), line: line) { XCTAssertEqual($0 as? BackupEnvelopeError, expected, line: line) }
    }

    func testRoundTripAcrossChunkBoundariesAndReportsDigests() throws {
        for size in [0, 1, chunk - 1, chunk, chunk + 1, chunk * 3 + 5] {
            let plain = Data((0 ..< size).map { UInt8($0 % 251) })
            let (sealed, digest) = try seal(plain)
            let stored = try Data(contentsOf: sealed)
            XCTAssertEqual(digest.plainSHA256, Data(SHA256.hash(data: plain)))
            XCTAssertEqual(digest.cipherSHA256, Data(SHA256.hash(data: stored)))
            XCTAssertEqual(digest.cipherSize, stored.count)
            if size >= 8 {
                XCTAssertNil(stored.range(of: plain.prefix(8)), "plaintext must not appear")
            }
            XCTAssertEqual(try open(sealed), plain, "size \(size)")
        }
    }

    func testSameInputEncryptsDifferentlyEachTime() throws {
        let plain = Data(repeating: 3, count: 40)
        let first = try Data(contentsOf: seal(plain).0)
        let second = try Data(contentsOf: seal(plain).0)
        XCTAssertNotEqual(first, second)
    }

    func testWrongBlobMissingKeyAndWrongKeyAreRejected() throws {
        let (sealed, _) = try seal(Data(repeating: 9, count: 40))
        assertFails(.authenticationFailed) { try open(sealed, blob: "file-b") }
        assertFails(.keyUnavailable) {
            try BackupEnvelope.decrypt(source: sealed, destination: url("x"), expectedBlobID: "file-a") { _ in nil }
        }
        assertFails(.authenticationFailed) { try open(sealed, key: SymmetricKey(size: .bits256)) }
    }

    func testTruncationReorderingAppendingAndHeaderChangesAreRejected() throws {
        let plain = Data((0 ..< (chunk * 3)).map { UInt8($0) })
        let (sealed, _) = try seal(plain)
        let bytes = try Data(contentsOf: sealed)
        let headerLength = 4 + 1 + 16 + 1 + "file-a".utf8.count + 60 + 4 + 4
        let frame = 1 + 4 + chunk + 16
        XCTAssertEqual(bytes.count, headerLength + frame * 3)

        func variant(_ data: Data) throws -> URL {
            let target = url("variant-\(UUID().uuidString)")
            try data.write(to: target)
            return target
        }
        assertFails(.truncated) { try open(variant(bytes.prefix(headerLength + frame * 2))) }
        assertFails(.truncated) { try open(variant(bytes.dropLast(3))) }
        var swapped = bytes.prefix(headerLength)
        swapped.append(bytes.subdata(in: headerLength + frame ..< headerLength + frame * 2))
        swapped.append(bytes.subdata(in: headerLength ..< headerLength + frame))
        swapped.append(bytes.suffix(frame))
        assertFails(.authenticationFailed) { try open(variant(swapped)) }
        assertFails(.trailingData) { try open(variant(bytes + Data([0]))) }
        var flipped = bytes
        flipped[headerLength + 10] ^= 1
        assertFails(.authenticationFailed) { try open(variant(flipped)) }
        var header = bytes
        header[headerLength - 5] ^= 1 // chunk size field
        assertFails(.authenticationFailed) { try open(variant(header)) }
        var magic = bytes
        magic[0] = 0
        assertFails(.invalidHeader) { try open(variant(magic)) }
        for flag: UInt8 in [2, 0xFF] {
            var unknownFlag = bytes
            unknownFlag[headerLength] = flag
            assertFails(.authenticationFailed) { try open(variant(unknownFlag)) }
        }
    }

    func testExistingDestinationsAreNeverReplaced() throws {
        let source = url("plain")
        try Data([1, 2, 3]).write(to: source)
        let existing = url("existing")
        try Data("keep".utf8).write(to: existing)
        XCTAssertThrowsError(
            try BackupEnvelope.encrypt(source: source, destination: existing, blobID: "file-a", backupKey: key, keyID: keyID),
        ) { XCTAssertEqual($0 as? BackupEnvelopeError, .unwritableDestination) }
        let (sealed, _) = try seal(Data([4, 5]))
        XCTAssertThrowsError(
            try BackupEnvelope.decrypt(source: sealed, destination: existing, expectedBlobID: "file-a") { _ in self.key },
        ) { XCTAssertEqual($0 as? BackupEnvelopeError, .unwritableDestination) }
        XCTAssertEqual(try Data(contentsOf: existing), Data("keep".utf8))
    }

    func testHeaderRejectsOutOfRangeFields() {
        let wrapped = Data(repeating: 0, count: 60)
        let prefix = Data(repeating: 0, count: 4)
        for header in [
            BackupEnvelopeHeader(keyID: Data(count: 15), blobID: "a", wrappedKey: wrapped, chunkSize: 16, noncePrefix: prefix),
            BackupEnvelopeHeader(keyID: keyID, blobID: "", wrappedKey: wrapped, chunkSize: 16, noncePrefix: prefix),
            BackupEnvelopeHeader(keyID: keyID, blobID: String(repeating: "a", count: 256), wrappedKey: wrapped, chunkSize: 16, noncePrefix: prefix),
            BackupEnvelopeHeader(keyID: keyID, blobID: "a", wrappedKey: wrapped, chunkSize: 0, noncePrefix: prefix),
            BackupEnvelopeHeader(keyID: keyID, blobID: "a", wrappedKey: wrapped, chunkSize: 16 * 1024 * 1024 + 1, noncePrefix: prefix),
        ] {
            XCTAssertThrowsError(try header.serialized())
        }
    }
}
