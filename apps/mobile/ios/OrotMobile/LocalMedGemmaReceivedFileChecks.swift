import CryptoKit
import Darwin
import Foundation

/// Stateless checks of a caller-owned borrowed file descriptor; never mint a receipt or perform a write.
enum LocalMedGemmaReceivedFileChecks {
    static let receiptAttribute = "app.orot.medgemma.received.v1"

    struct Receipt: Codable {
        let revision: String
        let name: String
        let length: Int64
        let device: Int64
        let inode: UInt64
        let modifiedSeconds: Int64
        let modifiedNanoseconds: Int64
        let fingerprint: Data
    }

    static func receiptFingerprint(_ fd: Int32, opened: stat, name: String, length: Int64) -> Data? {
        let bytes = fgetxattr(fd, receiptAttribute, nil, 0, 0, 0)
        guard (1 ... 1024).contains(bytes) else { return nil }
        var encoded = Data(count: bytes)
        guard encoded.withUnsafeMutableBytes({ fgetxattr(fd, receiptAttribute, $0.baseAddress, $0.count, 0, 0) }) == bytes,
              let receipt = try? JSONDecoder().decode(Receipt.self, from: encoded),
              receipt.revision == LocalMedGemmaPublisherTransfer.revision,
              receipt.name == name, receipt.length == length, receipt.device == Int64(opened.st_dev),
              receipt.inode == UInt64(opened.st_ino),
              receipt.modifiedSeconds == Int64(opened.st_mtimespec.tv_sec),
              receipt.modifiedNanoseconds == Int64(opened.st_mtimespec.tv_nsec),
              receipt.fingerprint.count == SHA256.byteCount
        else { return nil }
        return receipt.fingerprint
    }

    static func isUnchangedEntry(in dfd: Int32, name: String, length: Int64, opened: stat) -> Bool {
        var present = stat()
        return fstatat(dfd, name, &present, AT_SYMLINK_NOFOLLOW) == 0 &&
            isOwned(present, length: length) && present.st_dev == opened.st_dev && present.st_ino == opened.st_ino &&
            present.st_mtimespec.tv_sec == opened.st_mtimespec.tv_sec &&
            present.st_mtimespec.tv_nsec == opened.st_mtimespec.tv_nsec &&
            present.st_ctimespec.tv_sec == opened.st_ctimespec.tv_sec &&
            present.st_ctimespec.tv_nsec == opened.st_ctimespec.tv_nsec
    }

    static func isOwned(_ file: stat, length: Int64, mode: mode_t = 0o400) -> Bool {
        file.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG) && file.st_mode & 0o777 == mode &&
            file.st_uid == geteuid() && file.st_nlink == 1 && file.st_size == length
    }

    static func sameDirectory(_ dfd: Int32, named directory: URL) -> Bool {
        var held = stat()
        var named = stat()
        return fstat(dfd, &held) == 0 && held.st_uid == geteuid() && held.st_mode & 0o022 == 0 &&
            directory.path.withCString { lstat($0, &named) } == 0 &&
            named.st_mode & mode_t(S_IFMT) == mode_t(S_IFDIR) &&
            held.st_dev == named.st_dev && held.st_ino == named.st_ino
    }

    static func digest(_ fd: Int32, length: Int64, current: () -> Bool) -> Data? {
        var hash = SHA256()
        var buffer = Data(count: 256 * 1024)
        var readBytes: Int64 = 0
        while readBytes < length {
            guard current(), !Task.isCancelled else { return nil }
            let n = buffer.withUnsafeMutableBytes { Darwin.pread(fd, $0.baseAddress, $0.count, readBytes) }
            if n < 0, errno == EINTR {
                continue
            }
            guard n > 0, n <= length - readBytes else { return nil }
            buffer.withUnsafeBytes {
                hash.update(bufferPointer: UnsafeRawBufferPointer(start: $0.baseAddress, count: n))
            }
            readBytes += Int64(n)
        }
        return Data(hash.finalize())
    }

    static func requireAvailableDestination(_ directory: URL, name: String, verifyCompleted: (Int32) -> Bool) throws {
        let dfd = directory.path.withCString { open($0, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC) }
        if dfd < 0 {
            if errno == ENOENT {
                return
            }
            throw LocalMedGemmaTransferError.destinationUnavailable
        }
        defer { close(dfd) }
        var folder = stat()
        var slot = stat()
        guard fstat(dfd, &folder) == 0, folder.st_uid == geteuid(), folder.st_mode & 0o022 == 0
        else { throw LocalMedGemmaTransferError.destinationUnavailable }
        let missing = fstatat(dfd, name, &slot, AT_SYMLINK_NOFOLLOW) != 0 && errno == ENOENT
        let valid = !missing && verifyCompleted(dfd)
        var visible = stat()
        guard directory.path.withCString({ lstat($0, &visible) }) == 0,
              visible.st_mode & mode_t(S_IFMT) == mode_t(S_IFDIR),
              visible.st_dev == folder.st_dev, visible.st_ino == folder.st_ino
        else { throw LocalMedGemmaTransferError.destinationUnavailable }
        if valid {
            throw LocalMedGemmaTransferError.alreadyReceived
        }
        if !missing {
            throw LocalMedGemmaTransferError.destinationUnavailable
        }
    }
}
