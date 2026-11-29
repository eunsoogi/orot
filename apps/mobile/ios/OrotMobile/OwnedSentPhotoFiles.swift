import CryptoKit
import Darwin
import Foundation

/// Dormant file owner; no existing picker, bridge or provider invokes it.
final class OwnedSentPhotoFiles {
    enum Failure: Error { case denied, invalid, unavailable }
    enum Access: Equatable {
        case stage(reply: String, sentDigest: Data)
        case read(reply: String, file: UUID)
        case discardStage(reply: String, file: UUID)
        case cleanup(file: UUID)
    }

    /// Reprove exact operation and protected-data ownership without reentering this store.
    typealias Authorize = (Access) -> Bool
    struct Protection {
        let apply: (URL) throws -> Void
        let verify: (URL) throws -> Bool
    }

    /// Only the trusted native normalizer can mint bytes for the future send pipeline.
    /// The completed send owner must independently match this exact byte digest to stage.
    struct Prepared {
        let jpeg: Data
        fileprivate let reply: String
        fileprivate let digest: Data
        fileprivate let completion: OwnedSentPhotoAcknowledgment.Completed?
        fileprivate init(jpeg: Data, reply: String, completion: OwnedSentPhotoAcknowledgment.Completed? = nil) {
            self.jpeg = jpeg
            self.reply = reply
            self.completion = completion
            digest = Data(SHA256.hash(data: jpeg))
        }
    }

    static func prepare(pixels: Data, reply: String) throws -> Prepared {
        guard validOwnedSentPhotoReply(reply) else { throw Failure.invalid }
        return try Prepared(jpeg: ConversationPhotoNormalizer.normalize(pixelContainer: pixels), reply: reply)
    }

    /// Keep the exact acknowledged bytes; never re-encode a sent image.
    static func prepare(completed: OwnedSentPhotoAcknowledgment.Completed, reply: String) throws -> Prepared {
        guard validOwnedSentPhotoReply(reply), completed.reply == reply else { throw Failure.invalid }
        return Prepared(jpeg: completed.jpeg, reply: reply, completion: completed)
    }

    private static let compartment = "OwnedSentConversationPhotos"
    private static let headerLength = OwnedSentPhotoEnvelope.headerLength
    private let container: URL
    private let protection: Protection
    private let writerEpoch = UUID(), reservationOwner = NSObject()
    private let lock = NSLock()
    private let fileManager = FileManager.default

    @MainActor static func local() throws -> OwnedSentPhotoFiles {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { throw Failure.unavailable }
        return OwnedSentPhotoFiles(container: support, protection: .device)
    }

    init(container: URL, protection: Protection) {
        self.container = container
        self.protection = protection
    }

    /// The same-byte native completion owner allocates before SQL or file I/O.
    func reserve(_ image: Prepared, expiryMs: Int64, nowMs: Int64, authorized: Authorize) -> OwnedSentPhotoWriteReservation? {
        guard nowMs >= 0, expiryMs > nowMs, expiryMs - nowMs <= 15 * 60 * 1000,
              authorized(.stage(reply: image.reply, sentDigest: image.digest)),
              image.completion?.reserve(reply: image.reply) == true else { return nil }
        return OwnedSentPhotoWriteReservation(owner: reservationOwner, reply: image.reply, digest: image.digest,
                                              writerEpoch: writerEpoch, expiresAtMs: expiryMs)
    }

    /// A trusted native-only SQL owner must attest the committed exact intent,
    /// not merely echo an ID from JS. Recheck the live lease and expiry at every
    /// existing file-protection boundary. Never retry an attempted reservation.
    func stageReserved(_ image: Prepared, reservation: OwnedSentPhotoWriteReservation, nowMs: () -> Int64,
                       verifiedIntent: (OwnedSentPhotoWriteReservation.Intent) -> Bool, seal: OwnedSentPhotoEnvelope.Seal? = nil,
                       authorized: Authorize) throws -> UUID
    {
        func current(_ access: Access) -> Bool {
            reservation.isFresh(nowMs: nowMs()) && verifiedIntent(reservation.intent) && authorized(access)
        }
        guard current(.stage(reply: image.reply, sentDigest: image.digest)),
              reservation.consume(owner: reservationOwner, reply: image.reply, digest: image.digest, writerEpoch: writerEpoch)
        else { throw Failure.denied }
        return try write(image, file: reservation.intent.file, seal: seal, authorized: current)
    }

    func stage(_ image: Prepared, authorized: Authorize) throws -> UUID {
        try write(image, file: UUID(), authorized: authorized)
    }

    private func write(_ image: Prepared, file: UUID, seal: OwnedSentPhotoEnvelope.Seal? = nil, authorized: Authorize) throws -> UUID {
        try lock.withLock {
            let access = Access.stage(reply: image.reply, sentDigest: image.digest)
            guard authorized(access) else { throw Failure.denied }
            let root = try directory(create: true)
            let destination = Self.fileURL(root, file)
            let payload = try OwnedSentPhotoEnvelope.encode(jpeg: image.jpeg, reply: image.reply, file: file, seal: seal)
            guard authorized(access) else { throw Failure.denied }
            // Exclusively create an empty file, then prove protection and backup exclusion
            // before writing a byte. Failure only removes the file this stage created.
            let descriptor = open(destination.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, S_IRUSR | S_IWUSR)
            guard descriptor >= 0 else { throw Failure.unavailable }
            let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
            defer { try? handle.close() }
            do {
                try protection.apply(destination)
                try verify(destination, kind: .typeRegular)
                guard authorized(access) else { throw Failure.denied }
                try handle.write(contentsOf: payload)
                try handle.synchronize()
                try verify(destination, kind: .typeRegular)
                try verify(root, kind: .typeDirectory)
                guard authorized(access) else { throw Failure.denied }
                return file
            } catch {
                try? fileManager.removeItem(at: destination)
                throw error
            }
        }
    }

    /// Exact single-file reopen. Reprove the caller and on-disk protection across the read.
    func read(reply: String, file: UUID, seal: OwnedSentPhotoEnvelope.Seal? = nil, authorized: Authorize) throws -> Data {
        try withReadEnvelope(reply: reply, file: file, authorized: authorized) {
            try OwnedSentPhotoEnvelope.decode($0, reply: reply, file: file, seal: seal)
        }
    }

    /// An ordered cold worker can load the native envelope, never decode it without the device seal.
    func readEnvelope(reply: String, file: UUID, authorized: Authorize) throws -> Data {
        try withReadEnvelope(reply: reply, file: file, authorized: authorized) { $0 }
    }

    private func withReadEnvelope<T>(
        reply: String, file: UUID, authorized: Authorize, transform: (Data) throws -> T,
    ) throws -> T {
        try lock.withLock {
            guard validOwnedSentPhotoReply(reply) else { throw Failure.invalid }
            let access = Access.read(reply: reply, file: file)
            guard authorized(access) else { throw Failure.denied }
            let root = try directory(create: false)
            let bytes = try readPayload(Self.fileURL(root, file)) { authorized(access) }
            let result = try transform(bytes)
            try verify(root, kind: .typeDirectory)
            guard authorized(access) else { throw Failure.denied }
            return result
        }
    }

    /// Rollback may remove only the exact stage it created, not another reply's file.
    func discardStage(reply: String, file: UUID, seal: OwnedSentPhotoEnvelope.Seal? = nil, authorized: Authorize) throws {
        try lock.withLock {
            guard validOwnedSentPhotoReply(reply) else { throw Failure.invalid }
            let access = Access.discardStage(reply: reply, file: file)
            try remove(file, allowed: { authorized(access) }) { url in
                let payload = try readPayload(url) { authorized(access) }
                _ = try OwnedSentPhotoEnvelope.decode(payload, reply: reply, file: file, seal: seal)
            }
        }
    }

    /// Idempotent cleanup needs the exact durable deletion receipt; no access to image bytes.
    func cleanup(file: UUID, authorized: Authorize) throws {
        try lock.withLock {
            try remove(file, allowed: { authorized(.cleanup(file: file)) }) { _ in }
        }
    }

    private func remove(_ file: UUID, allowed: () -> Bool, reprove: (URL) throws -> Void) throws {
        guard allowed() else { throw Failure.denied }
        do {
            let root = try directory(create: false)
            let url = Self.fileURL(root, file)
            try verify(url, kind: .typeRegular)
            try reprove(url)
            try verify(root, kind: .typeDirectory)
            guard allowed() else { throw Failure.denied }
            try fileManager.removeItem(at: url)
        } catch let error as NSError where error.domain == NSCocoaErrorDomain
            && error.code == NSFileReadNoSuchFileError
        {
            // Acknowledging an already absent file is valid only for this exact live receipt.
            guard allowed() else { throw Failure.denied }
        }
    }

    private func directory(create: Bool) throws -> URL {
        let url = container.appendingPathComponent(Self.compartment, isDirectory: true)
        if create {
            do {
                try verify(url, kind: .typeDirectory)
                return url
            } catch let error as NSError where error.domain == NSCocoaErrorDomain
                && error.code == NSFileReadNoSuchFileError
            {
                try fileManager.createDirectory(
                    at: url, withIntermediateDirectories: false, attributes: [.protectionKey: FileProtectionType.complete],
                )
                try protection.apply(url)
            }
        }
        try verify(url, kind: .typeDirectory)
        return url
    }

    private func verify(_ url: URL, kind: FileAttributeType) throws {
        let attributes = try fileManager.attributesOfItem(atPath: url.path)
        guard attributes[.type] as? FileAttributeType == kind,
              kind != .typeRegular || attributes[.referenceCount] as? Int == 1,
              try protection.verify(url)
        else { throw Failure.unavailable }
    }

    private func readPayload(_ url: URL, allowed: () -> Bool) throws -> Data {
        try readVerifiedOwnedSentPhotoPayload(
            url, headerLength: Self.headerLength, maximumImageBytes: ConversationPhotoNormalizer.maxOutputBytes,
            verify: { try self.verify(url, kind: .typeRegular) }, allowed: allowed,
        )
    }

    static func validGroupReply(_ reply: String) -> Bool {
        validOwnedSentPhotoReply(reply)
    }

    func writeVerifiedGroupMember(
        _ member: OwnedSentPhotoGroupWriter.Member, seal: OwnedSentPhotoEnvelope.Seal, current: () -> Bool,
    ) throws {
        let image = Prepared(jpeg: member.jpeg, reply: member.reply)
        _ = try write(image, file: member.file, seal: seal) { _ in current() }
    }

    func syncVerifiedGroupDirectory(current: () -> Bool) throws {
        try lock.withLock {
            guard current() else { throw Failure.denied }
            let root = try directory(create: false)
            try synchronizeOwnedPhotoGroupDirectory(root)
            try verify(root, kind: .typeDirectory)
            guard current() else { throw Failure.denied }
        }
    }

    private static func fileURL(_ root: URL, _ id: UUID) -> URL {
        root.appendingPathComponent(id.uuidString.lowercased()).appendingPathExtension("orotphoto")
    }
}
