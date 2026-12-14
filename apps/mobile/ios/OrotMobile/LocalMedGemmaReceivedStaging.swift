import CryptoKit
import Darwin
import Foundation

/// Only the byte writer constructs this token, with its unique staged name
/// and still-open file and directory. No caller closure runs under the owner lock.
struct LocalMedGemmaStagedPublication {
    fileprivate let directory: URL
    fileprivate let directoryFD: Int32
    fileprivate let fileFD: Int32
    fileprivate let stagedName: String
    fileprivate let completedLength: Int64

    private func directoryStillNamed() -> Bool {
        var held = stat()
        var visible = stat()
        return fstat(directoryFD, &held) == 0 &&
            directory.path.withCString { lstat($0, &visible) } == 0 &&
            visible.st_mode & mode_t(S_IFMT) == mode_t(S_IFDIR) &&
            visible.st_dev == held.st_dev && visible.st_ino == held.st_ino &&
            held.st_uid == geteuid() && held.st_mode & 0o022 == 0
    }

    private func exactName(_ name: String, requireComplete: Bool) -> Bool {
        var held = stat()
        var named = stat()
        guard fstat(fileFD, &held) == 0, fstatat(directoryFD, name, &named, AT_SYMLINK_NOFOLLOW) == 0
        else { return false }
        let permissions = named.st_mode & 0o777
        return named.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG) &&
            (permissions == 0o400 || (!requireComplete && permissions == 0o600)) &&
            named.st_uid == geteuid() && named.st_dev == held.st_dev && named.st_ino == held.st_ino &&
            named.st_nlink == 1 && (!requireComplete || named.st_size == completedLength)
    }

    func commit() throws {
        let received = LocalMedGemmaReceivedInventory.receivedName
        guard directoryStillNamed(), exactName(stagedName, requireComplete: true)
        else { throw LocalMedGemmaTransferError.file }
        // Capture the filesystem error at the same exclusive rename. An occupied
        // destination still fails without touching its already published file.
        guard renameatx_np(directoryFD, stagedName, directoryFD, received, UInt32(RENAME_EXCL)) == 0
        else { throw LocalMedGemmaReceivedBytes.classifyPOSIXWriteError(errno) }
        guard exactName(received, requireComplete: true), directoryStillNamed()
        else { throw LocalMedGemmaTransferError.file }
    }

    fileprivate func discardOwnedStage() {
        if directoryStillNamed(), exactName(stagedName, requireComplete: false) {
            _ = unlinkat(directoryFD, stagedName, 0)
        }
    }
}

final class LocalMedGemmaReceivedBytes {
    private let directoryHandle: FileHandle
    private let publication: LocalMedGemmaStagedPublication
    private let final: URL
    private let file: FileHandle
    private let expected: Int64
    private let digest: String?
    private let admission: LocalMedGemmaSettingsRetirement.Binding.TransferAdmission
    private weak var task: URLSessionTask?
    private let sealer: LocalMedGemmaReceivedReceiptSealer
    private var hasher = SHA256()
    private var isClosed = false
    private(set) var written: Int64 = 0

    init(
        directory: URL, length: Int64, digest: String?,
        admission: LocalMedGemmaSettingsRetirement.Binding.TransferAdmission, task: URLSessionTask,
        sealer: LocalMedGemmaReceivedReceiptSealer,
    ) throws {
        self.admission = admission
        self.task = task
        self.sealer = sealer
        guard length > 0, length <= LocalMedGemmaPublisherTransfer.maximumBytes else {
            throw LocalMedGemmaTransferError.invalidSize
        }
        expected = length
        self.digest = digest
        var directory = directory
        try FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700],
        )
        let stagedName = UUID().uuidString.lowercased() + ".partial"
        final = directory.appendingPathComponent(LocalMedGemmaReceivedInventory.receivedName)
        let dfd = directory.path.withCString { Darwin.open($0, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC) }
        guard dfd >= 0 else { throw LocalMedGemmaTransferError.file }
        let heldDirectory = FileHandle(fileDescriptor: dfd, closeOnDealloc: true)
        var directoryStatus = stat()
        guard fstat(dfd, &directoryStatus) == 0, directoryStatus.st_uid == geteuid(),
              directoryStatus.st_mode & 0o022 == 0
        else { throw LocalMedGemmaTransferError.file }
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        let fd = openat(dfd, stagedName, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode_t(0o600))
        guard fd >= 0 else {
            let failure = Self.classifyPOSIXWriteError(errno)
            try? heldDirectory.close()
            throw failure
        }
        directoryHandle = heldDirectory
        file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        publication = LocalMedGemmaStagedPublication(
            directory: directory, directoryFD: dfd, fileFD: fd, stagedName: stagedName, completedLength: length,
        )
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { discard(); throw LocalMedGemmaTransferError.file }
        #if os(iOS)
            do {
                try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: directory.appendingPathComponent(stagedName).path)
            } catch {
                discard()
                throw error
            }
        #endif
    }

    func append(_ bytes: Data) throws {
        guard let task, admission.isCurrent(task) else { throw LocalMedGemmaTransferError.cancelled }
        guard Int64(bytes.count) <= expected - written else { throw LocalMedGemmaTransferError.invalidSize }
        do {
            try file.write(contentsOf: bytes)
        } catch {
            throw Self.classifyWriteError(error)
        }
        hasher.update(data: bytes)
        written += Int64(bytes.count)
    }

    func finish() throws -> URL {
        guard let task, admission.isCurrent(task) else { throw LocalMedGemmaTransferError.cancelled }
        guard written == expected else { throw LocalMedGemmaTransferError.invalidSize }
        let fingerprint = Data(hasher.finalize())
        if let digest {
            let actual = fingerprint.map { String(format: "%02x", $0) }.joined()
            guard actual == digest else { throw LocalMedGemmaTransferError.integrity }
        }
        try sealer.seal(
            file.fileDescriptor, name: final.lastPathComponent, length: written, fingerprint: fingerprint,
        )
        guard fchmod(file.fileDescriptor, mode_t(0o400)) == 0
        else { throw Self.classifyPOSIXWriteError(errno) }
        do {
            try file.synchronize()
        } catch {
            throw Self.classifyWriteError(error)
        }
        try admission.publish(task, publication: publication)
        return final
    }

    /// Interpret errno only after a failed filesystem write, never after cleanup.
    static func classifyPOSIXWriteError(_ code: Int32) -> LocalMedGemmaTransferError {
        code == ENOSPC ? .storageFull : .file
    }

    /// Foundation stage creation, metadata and writes can report a direct or
    /// wrapped capacity failure. Do not label other filesystem errors as full.
    static func classifyWriteError(_ error: Error) -> Error {
        var cause = error as NSError
        for _ in 0 ..< 4 {
            if cause.domain == NSPOSIXErrorDomain {
                return cause.code == Int(ENOSPC) ? LocalMedGemmaTransferError.storageFull : error
            }
            guard cause.domain == NSCocoaErrorDomain else { return error }
            if cause.code == CocoaError.Code.fileWriteOutOfSpace.rawValue {
                return LocalMedGemmaTransferError.storageFull
            }
            guard let underlying = cause.userInfo[NSUnderlyingErrorKey] as? NSError else { return error }
            cause = underlying
        }
        return error
    }

    func discard() {
        guard !isClosed else { return }
        isClosed = true
        publication.discardOwnedStage()
        try? file.close()
        try? directoryHandle.close()
    }

    deinit { discard() }
}
