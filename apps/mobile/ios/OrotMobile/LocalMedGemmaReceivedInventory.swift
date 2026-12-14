import CryptoKit
import Darwin
import Foundation

/// Private app storage for received bytes, never a runtime ready marker.
/// A receipt resides on the staged inode: the same rename makes the bytes and
/// receipt jointly visible. It is app-local evidence, not publisher attestation.
enum LocalMedGemmaReceivedInventory {
    static let receivedName = LocalMedGemmaPublisherTransfer.revision + ".received"
    enum Verification { case receiptMetadata, fullLocalIntegrity }

    static func makeTransportStage(
        directory: URL, length: Int64, digest: String?,
        admission: LocalMedGemmaSettingsRetirement.Binding.TransferAdmission, task: URLSessionTask,
    ) throws -> LocalMedGemmaReceivedBytes {
        guard admission.isCurrent(task) else { throw LocalMedGemmaTransferError.cancelled }
        do {
            return try LocalMedGemmaReceivedBytes(
                directory: directory, length: length, digest: digest, admission: admission, task: task,
                sealer: LocalMedGemmaReceivedReceiptSealer(),
            )
        } catch {
            throw LocalMedGemmaReceivedBytes.classifyWriteError(error)
        }
    }

    static func appDirectory() throws -> URL {
        try FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: false,
        ).appendingPathComponent("OrotMedGemmaReceived", isDirectory: true)
    }

    fileprivate static func seal(_ fd: Int32, name: String, length: Int64, fingerprint: Data) throws {
        var file = stat()
        guard fstat(fd, &file) == 0, LocalMedGemmaReceivedFileChecks.isOwned(file, length: length, mode: 0o600), fingerprint.count == SHA256.byteCount
        else { throw LocalMedGemmaTransferError.file }
        let receipt = LocalMedGemmaReceivedFileChecks.Receipt(revision: LocalMedGemmaPublisherTransfer.revision, name: name,
                                                              length: length, device: Int64(file.st_dev), inode: UInt64(file.st_ino),
                                                              modifiedSeconds: Int64(file.st_mtimespec.tv_sec),
                                                              modifiedNanoseconds: Int64(file.st_mtimespec.tv_nsec), fingerprint: fingerprint)
        let encoded = try JSONEncoder().encode(receipt)
        try encoded.withUnsafeBytes { bytes in
            guard fsetxattr(fd, LocalMedGemmaReceivedFileChecks.receiptAttribute, bytes.baseAddress, bytes.count, 0, XATTR_CREATE) == 0
            else { throw LocalMedGemmaReceivedBytes.classifyPOSIXWriteError(errno) }
        }
    }

    /// Inventory is a bounded, read-only status check; no path or file handle
    /// crosses the native Settings view. Files with no matching receipt are ignored.
    static func containsCompleted(_ directory: URL,
                                  length: Int64 = LocalMedGemmaPublisherTransfer.artifactBytes,
                                  verification: Verification) -> Bool
    {
        let dfd = directory.path.withCString { open($0, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC) }
        guard dfd >= 0 else { return false }
        defer { close(dfd) }
        var folder = stat()
        guard fstat(dfd, &folder) == 0, folder.st_uid == geteuid(), folder.st_mode & 0o022 == 0,
              verify(dfd, directory: directory, name: receivedName, length: length, verification: verification)
        else { return false }
        var visible = stat()
        return directory.path.withCString { lstat($0, &visible) } == 0 &&
            visible.st_mode & mode_t(S_IFMT) == mode_t(S_IFDIR) &&
            visible.st_dev == folder.st_dev && visible.st_ino == folder.st_ino
    }

    /// Reject an occupied, inaccessible, or replaced canonical destination
    /// before constructing the URLSession. Final RENAME_EXCL remains decisive.
    static func requireAvailableDestination(
        _ directory: URL, length: Int64 = LocalMedGemmaPublisherTransfer.artifactBytes,
    ) throws {
        try LocalMedGemmaReceivedFileChecks.requireAvailableDestination(directory, name: receivedName) { dfd in
            verify(dfd, directory: directory, name: receivedName, length: length, verification: .receiptMetadata)
        }
    }

    final class HeldExplicitRead: @unchecked Sendable {
        private let lock = NSLock()
        private var attempted = false
        private var importTicketIssued = false
        private var provenDigest: Data?
        private let folder: FileHandle
        private let file: FileHandle
        private let directory: URL
        private let length: Int64
        private let owner: LocalMedGemmaSettingsRetirement.Binding.ReceivedReadAdmission

        fileprivate init(folder: FileHandle, file: FileHandle, directory: URL, length: Int64,
                         owner: LocalMedGemmaSettingsRetirement.Binding.ReceivedReadAdmission)
        {
            self.folder = folder
            self.file = file
            self.directory = directory
            self.length = length
            self.owner = owner
        }

        var hasCurrentImportDescriptor: Bool {
            owner.hasCurrentImportDescriptor
        }

        var runtimeScopeIsCurrent: Bool {
            owner.isCurrent || owner.hasCurrentImportDescriptor
        }

        func copyLocalDigest(to target: UnsafeMutablePointer<UInt8>) -> Bool {
            guard owner.hasCurrentImportDescriptor, let digest = lock.withLock({ provenDigest }),
                  digest.count == SHA256.byteCount else { return false }
            digest.copyBytes(to: target, count: SHA256.byteCount)
            return owner.hasCurrentImportDescriptor
        }

        func retireImport() {
            owner.retire()
        }

        func claimImportPublication() -> Bool {
            // One bounded metadata reproof at the genuine marker cut. No
            // pathname reopen or four-gigabyte hash under the store lock.
            guard owner.hasCurrentImportDescriptor,
                  LocalMedGemmaReceivedFileChecks.sameDirectory(folder.fileDescriptor, named: directory),
                  LocalMedGemmaReceivedInventory.verifyOpened(
                      file.fileDescriptor, in: folder.fileDescriptor, directory: directory,
                      name: LocalMedGemmaReceivedInventory.receivedName, length: length,
                      verification: .receiptMetadata, current: { self.owner.hasCurrentImportDescriptor },
                  ),
                  LocalMedGemmaReceivedFileChecks.sameDirectory(folder.fileDescriptor, named: directory)
            else { return false }
            return owner.claimImportPublication()
        }

        /// Creates a short-lived one-shot ticket, not an engine or install marker.
        func makeImportTicket(lifetime: TimeInterval = 15) -> LocalMedGemmaImportTicket? {
            lock.withLock {
                guard !importTicketIssued, !attempted,
                      let ticket = LocalMedGemmaImportTicket.issue(LocalMedGemmaImportTicketRequest(self), lifetime: lifetime) else { return nil }
                importTicketIssued = true
                return ticket
            }
        }

        /// For an app-owned future installation transaction only. Receiving
        /// this descriptor does not grant installed state or engine access.
        func takeProvedReadOnlyFD(turnCurrent: () -> Bool = { true }) -> Int32 {
            var measured: Data?
            guard !Thread.isMainThread,
                  lock.withLock({
                      if attempted {
                          return false
                      }; attempted = true; return true }),
                  owner.isCurrent, turnCurrent(),
                  LocalMedGemmaReceivedFileChecks.sameDirectory(folder.fileDescriptor, named: directory),
                  LocalMedGemmaReceivedInventory.verifyOpened(
                      file.fileDescriptor, in: folder.fileDescriptor, directory: directory,
                      name: LocalMedGemmaReceivedInventory.receivedName, length: length,
                      verification: .fullLocalIntegrity, current: { self.owner.isCurrent && turnCurrent() },
                      recordLocalDigest: { measured = $0 },
                  ),
                  LocalMedGemmaReceivedFileChecks.sameDirectory(folder.fileDescriptor, named: directory),
                  measured != nil, turnCurrent(), lseek(file.fileDescriptor, 0, SEEK_SET) == 0
            else { return -1 }
            let fd = owner.claimReadOnlyDescriptor(file.fileDescriptor)
            if fd >= 0 {
                lock.withLock { provenDigest = measured }
            }
            return fd
        }
    }

    /// This consumes an already-issued explicit native owner's one-use read
    /// admission; it does not mint an intent, load weights, or select a provider.
    static func holdForExplicitNativeUse(
        _ directory: URL, binding: LocalMedGemmaSettingsRetirement.Binding,
        length: Int64 = LocalMedGemmaPublisherTransfer.artifactBytes,
    ) -> HeldExplicitRead? {
        guard let admission = binding.claimReceivedRead() else { return nil }
        let dfd = directory.path.withCString { open($0, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC) }
        guard dfd >= 0 else { return nil }
        let folder = FileHandle(fileDescriptor: dfd, closeOnDealloc: true)
        guard admission.isCurrent, LocalMedGemmaReceivedFileChecks.sameDirectory(dfd, named: directory) else { return nil }
        let fd = openat(dfd, receivedName, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        guard flock(fd, LOCK_SH | LOCK_NB) == 0,
              verifyOpened(fd, in: dfd, directory: directory, name: receivedName, length: length,
                           verification: .receiptMetadata, current: { admission.isCurrent })
        else { return nil }
        return HeldExplicitRead(folder: folder, file: file, directory: directory, length: length, owner: admission)
    }

    private static func verify(_ dfd: Int32, directory: URL, name: String, length: Int64,
                               verification: Verification) -> Bool
    {
        let fd = openat(dfd, name, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        return verifyOpened(fd, in: dfd, directory: directory, name: name, length: length,
                            verification: verification, current: { true })
    }

    private static func verifyOpened(_ fd: Int32, in dfd: Int32, directory: URL, name: String, length: Int64,
                                     verification: Verification, current: () -> Bool,
                                     recordLocalDigest: ((Data) -> Void)? = nil) -> Bool
    {
        guard current(), !Task.isCancelled, length > 0,
              length <= LocalMedGemmaPublisherTransfer.maximumBytes else { return false }
        var opened = stat()
        guard fstat(fd, &opened) == 0, LocalMedGemmaReceivedFileChecks.isOwned(opened, length: length) else { return false }
        #if os(iOS)
            // Public Foundation exposes this protection metadata by path, not
            // by FD. The separate held-FD identity check is not an FD-level
            // assertion of Data Protection class.
            let path = directory.appendingPathComponent(name).path
            guard let attributes = try? FileManager.default.attributesOfItem(atPath: path),
                  attributes[.protectionKey] as? FileProtectionType == .complete
            else { return false }
        #endif
        guard let fingerprint = LocalMedGemmaReceivedFileChecks.receiptFingerprint(fd, opened: opened, name: name, length: length) else { return false }
        if verification == .fullLocalIntegrity {
            guard LocalMedGemmaReceivedFileChecks.digest(fd, length: length, current: current) == fingerprint
            else { return false }
        }
        guard current(), !Task.isCancelled,
              LocalMedGemmaReceivedFileChecks.isUnchangedEntry(in: dfd, name: name, length: length, opened: opened)
        else { return false }
        if verification == .fullLocalIntegrity {
            recordLocalDigest?(fingerprint)
        }
        return true
    }
}

/// Creation remains confined to the original receipt and transport source file.
struct LocalMedGemmaReceivedReceiptSealer {
    fileprivate init() {}

    func seal(_ fd: Int32, name: String, length: Int64, fingerprint: Data) throws {
        try LocalMedGemmaReceivedInventory.seal(fd, name: name, length: length, fingerprint: fingerprint)
    }
}

/// Only the original held-reader method can mint this ticket request under its lock.
struct LocalMedGemmaImportTicketRequest {
    fileprivate init(_ proof: LocalMedGemmaReceivedInventory.HeldExplicitRead) {
        self.proof = proof
    }

    let proof: LocalMedGemmaReceivedInventory.HeldExplicitRead
}
