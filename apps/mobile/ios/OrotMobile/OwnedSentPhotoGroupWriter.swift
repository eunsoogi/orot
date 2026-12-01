import Darwin
import Foundation
import OpenAIProvider

/// Default-off native writer. Every file uses the existing OS-protected compartment
/// and a separate authenticated domain derived from the same durable ordered SQL receipt.
final class OwnedSentPhotoGroupWriter {
    struct Intent: Equatable, Sendable {
        let reply: String
        let sessionID: String
        let sessionVersion: Int64
        let generation: Int64
        let writerEpoch: UUID
        let expiresAtMs: Int64
        let files: [UUID]

        var valid: Bool {
            OwnedSentPhotoFiles.validGroupReply(reply) && !sessionID.isEmpty &&
                sessionVersion >= 0 && generation >= 0 && expiresAtMs >= 0 &&
                (1 ... 3).contains(files.count) && Set(files).count == files.count
        }
    }

    struct SealedGroup {
        let intent: Intent
        fileprivate init(_ intent: Intent) {
            self.intent = intent
        }
    }

    struct ColdSnapshot: Sendable {
        let intent: Intent
        fileprivate let envelopes: [Data]

        @MainActor func authenticate(
            _ authentication: ConversationPhotoDeviceSeal.Authentication, current: () -> Bool,
        ) throws -> [Data] {
            let seal = OwnedSentPhotoEnvelope.Seal(authentication).scoped(to: OwnedSentPhotoGroupWriter.manifest(intent))
            let images = try zip(intent.files, envelopes).map { file, envelope in
                guard current() else { throw OwnedSentPhotoFiles.Failure.denied }
                return try OwnedSentPhotoEnvelope.decode(envelope, reply: intent.reply, file: file, seal: seal)
            }
            guard OwnedSentPhotoGroupWriter.validJPEGs(images, count: intent.files.count), current()
            else { throw OwnedSentPhotoFiles.Failure.denied }
            return images
        }
    }

    struct Member {
        let reply: String
        let file: UUID
        let jpeg: Data
        fileprivate init(reply: String, file: UUID, jpeg: Data) {
            self.reply = reply
            self.file = file
            self.jpeg = jpeg
        }
    }

    private let files: OwnedSentPhotoFiles
    private let lock = NSLock()

    init(files: OwnedSentPhotoFiles) {
        self.files = files
    }

    static func localWorker() throws -> OwnedSentPhotoGroupWriter {
        guard let support = FileManager.default.urls(
            for: .applicationSupportDirectory, in: .userDomainMask,
        ).first else { throw OwnedSentPhotoFiles.Failure.unavailable }
        return OwnedSentPhotoGroupWriter(files: OwnedSentPhotoFiles(container: support, protection: .device))
    }

    /// The exact committed reservation must be claimed once by the canonical
    /// native writer. On ambiguous failure, leave successful prefix files
    /// tracked by the reservation; only its retired SQL cleanup receipts may unlink.
    @MainActor func stage(
        _ intent: Intent,
        sent: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
        orderedJPEGs: [Data],
        seal: OwnedSentPhotoEnvelope.Seal,
        now: () -> Int64,
        claimCommittedOnce: @escaping (Intent) -> Bool,
        currentlyOwns: (Intent) -> Bool,
    ) throws -> SealedGroup {
        try stageAuthorized(
            intent, sent: sent, orderedJPEGs: orderedJPEGs, groupSeal: seal.scoped(to: Self.manifest(intent)),
            now: now, claimCommittedOnce: claimCommittedOnce, currentlyOwns: currentlyOwns,
        )
    }

    func stageOnWorker(
        _ intent: Intent,
        sent: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
        borrowed: [UnsafeRawBufferPointer],
        prepared: OwnedSentPhotoWorkerLease,
        now: () -> Int64,
        ownsClaim: (Intent) -> Bool,
    ) throws -> SealedGroup {
        try prepared.use(exact: intent) { approved in
            try stageAuthorized(
                intent, sent: sent, orderedJPEGs: borrowed.map { Data($0) }, groupSeal: approved, now: now,
                claimCommittedOnce: nil, currentlyOwns: { exact in
                    prepared.confirmsClaim(exact) { ownsClaim(exact) }
                },
            )
        }
    }

    private func stageAuthorized(
        _ intent: Intent,
        sent: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
        orderedJPEGs: [Data],
        groupSeal: OwnedSentPhotoEnvelope.Seal,
        now: () -> Int64,
        claimCommittedOnce: ((Intent) -> Bool)?,
        currentlyOwns: (Intent) -> Bool,
    ) throws -> SealedGroup {
        try lock.withLock {
            func current() -> Bool {
                let instant = now()
                return instant >= 0 && instant < intent.expiresAtMs && currentlyOwns(intent)
            }
            guard intent.valid, sent.reply == intent.reply,
                  Self.validJPEGs(orderedJPEGs, count: intent.files.count),
                  sent.matchesBorrowedBytes(orderedJPEGs),
                  current()
            else { throw OwnedSentPhotoFiles.Failure.denied }
            if let claimCommittedOnce, !claimCommittedOnce(intent) || !current() {
                throw OwnedSentPhotoFiles.Failure.denied
            }
            for (file, jpeg) in zip(intent.files, orderedJPEGs) {
                guard current() else { throw OwnedSentPhotoFiles.Failure.denied }
                let member = Member(reply: intent.reply, file: file, jpeg: jpeg)
                try files.writeVerifiedGroupMember(member, seal: groupSeal, current: current)
            }
            try files.syncVerifiedGroupDirectory(current: current)
            let written = try readComplete(intent, seal: groupSeal, current: current)
            guard sent.matchesBorrowedBytes(written), current()
            else { throw OwnedSentPhotoFiles.Failure.denied }
            return SealedGroup(intent)
        }
    }

    /// The read caller must obtain this exact ordered intent from an independently
    /// enrolled, still-current committed SQL row, not from an archive marker.
    @MainActor func borrow(
        _ intent: Intent,
        seal: OwnedSentPhotoEnvelope.Seal,
        currentlyOwns: (Intent) -> Bool,
    ) throws -> [Data] {
        try lock.withLock {
            guard intent.valid, currentlyOwns(intent)
            else { throw OwnedSentPhotoFiles.Failure.denied }
            return try readComplete(
                intent, seal: seal.scoped(to: Self.manifest(intent)), current: { currentlyOwns(intent) },
            )
        }
    }

    /// No authentication/key operation occurs on this worker. An immutable
    /// committed receipt is still required before reading *any* owned envelope.
    func readColdSnapshot(_ intent: Intent, current: () -> Bool) throws -> ColdSnapshot {
        guard !Thread.isMainThread else { throw OwnedSentPhotoFiles.Failure.denied }
        return try lock.withLock {
            guard intent.valid, current() else { throw OwnedSentPhotoFiles.Failure.denied }
            var envelopes: [Data] = []
            var total = 0
            for file in intent.files {
                let data = try files.readEnvelope(reply: intent.reply, file: file) { _ in current() }
                total += data.count - OwnedSentPhotoEnvelope.headerLength
                guard total <= 4 * 1024 * 1024, current() else { throw OwnedSentPhotoFiles.Failure.denied }
                envelopes.append(data)
            }
            return ColdSnapshot(intent: intent, envelopes: envelopes)
        }
    }

    private func readComplete(
        _ intent: Intent,
        seal: OwnedSentPhotoEnvelope.Seal,
        current: () -> Bool,
    ) throws -> [Data] {
        let data = try intent.files.map { file in
            try files.read(reply: intent.reply, file: file, seal: seal) { _ in current() }
        }
        guard Self.validJPEGs(data, count: intent.files.count), current()
        else { throw OwnedSentPhotoFiles.Failure.denied }
        return data
    }

    /// Lengths are fixed except the explicitly framed session ID. No separate
    /// manifest file can become an orphan outside the SQL cleanup inventory.
    static func manifest(_ intent: Intent) -> Data {
        var data = Data("orot.sent-photo-group.v1\0".utf8)
        data.append(contentsOf: "\(intent.sessionID.utf8.count):\(intent.sessionID)".utf8)
        data.append(contentsOf: ":\(intent.sessionVersion):\(intent.generation):".utf8)
        data.append(contentsOf: intent.writerEpoch.uuidString.lowercased().utf8)
        data.append(contentsOf: ":\(intent.expiresAtMs):".utf8)
        data.append(contentsOf: intent.reply.utf8)
        data.append(UInt8(intent.files.count))
        for file in intent.files {
            data.append(contentsOf: file.uuidString.lowercased().utf8)
        }
        return data
    }

    static func validJPEGs(_ jpegs: [Data], count: Int) -> Bool {
        guard jpegs.count == count else { return false }
        var total = 0
        for jpeg in jpegs {
            let length = jpeg.count
            guard length >= 4, length <= ConversationPhotoNormalizer.maxOutputBytes,
                  jpeg.prefix(2).elementsEqual([0xFF, 0xD8]),
                  jpeg.suffix(2).elementsEqual([0xFF, 0xD9])
            else { return false }
            total += length
        }
        return total <= 4 * 1024 * 1024
    }
}

func synchronizeOwnedPhotoGroupDirectory(_ root: URL) throws {
    let fd = open(root.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
    guard fd >= 0 else { throw OwnedSentPhotoFiles.Failure.unavailable }
    defer { close(fd) }
    var opened = stat(), current = stat()
    guard fstat(fd, &opened) == 0, (opened.st_mode & S_IFMT) == S_IFDIR,
          fsync(fd) == 0, lstat(root.path, &current) == 0,
          current.st_dev == opened.st_dev, current.st_ino == opened.st_ino
    else { throw OwnedSentPhotoFiles.Failure.unavailable }
}
