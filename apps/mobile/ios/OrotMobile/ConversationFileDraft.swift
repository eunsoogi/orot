import Foundation

/// One instance per draft and recipient. Invalidate on lock, replacement or exit.
/// Only a receipt leaves the draft. There is deliberately no transfer API.
final class ConversationFileDraft: @unchecked Sendable {
    struct Receipt: Equatable {
        let id: UUID
        let mediaType: String
        let byteCount: Int
    }

    private let lock = NSLock()
    private var active = true
    private var pending: UUID?
    private var stored: (Receipt, Data)?
    private let maximumBytes: Int

    /// No default budget. A missing recipient policy must leave the picker disabled.
    init?(maximumBytes: Int?) {
        guard let maximumBytes, maximumBytes > 0, maximumBytes < Int.max else { return nil }
        self.maximumBytes = maximumBytes
    }

    func begin() -> UUID? {
        lock.withLock {
            guard active, pending == nil, stored == nil else { return nil }
            let id = UUID()
            pending = id
            return id
        }
    }

    func cancel(_ id: UUID) {
        lock.withLock {
            if pending == id {
                pending = nil
            }
        }
    }

    func invalidate() {
        lock.withLock {
            active = false
            pending = nil
            stored = nil
        }
    }

    func remove(_ id: UUID) {
        lock.withLock {
            if stored?.0.id == id {
                stored = nil
            }
        }
    }

    var receipt: Receipt? {
        lock.withLock { stored?.0 }
    }

    var blocksTextOnlySend: Bool {
        lock.withLock { pending != nil || stored != nil }
    }

    /// Exact local identity only. A match does not grant permission to send.
    func matchesOriginal(_ receipt: Receipt, bytes: Data) -> Bool {
        lock.withLock {
            guard let stored, stored.0 == receipt else { return false }
            return stored.1 == bytes
        }
    }

    /// Consumes and returns the in-memory validated bytes only when the live receipt matches.
    /// Callers must check recipient capability and explicit file consent before invoking this.
    func consumeVerifiedOriginal(_ receipt: Receipt) -> Data? {
        lock.withLock {
            guard active, let stored, stored.0 == receipt else { return nil }
            let bytes = stored.1
            self.stored = nil
            return bytes
        }
    }

    func isPending(_ id: UUID) -> Bool {
        lock.withLock { pending == id }
    }

    func stage(_ id: UUID, extension ext: String, mediaType: String,
               scope: any ConversationFileScope) throws -> Receipt
    {
        guard isPending(id) else { throw ConversationFileValidation.Failure.unavailable }
        defer { cancel(id) }
        let bytes = try ConversationFileValidation.validate(
            fileExtension: ext, mediaType: mediaType, maximumBytes: maximumBytes, scope: scope,
        )
        return try lock.withLock {
            guard pending == id else { throw ConversationFileValidation.Failure.unavailable }
            let receipt = Receipt(id: id, mediaType: mediaType, byteCount: bytes.count)
            stored = (receipt, bytes)
            pending = nil
            return receipt
        }
    }
}
