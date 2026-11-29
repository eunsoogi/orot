import Foundation

/// Opaque in-process reservation; only its identifiers, not the prepared bytes
/// or digest, belong in the protected SQL intent. No React bridge exposes it.
final class OwnedSentPhotoWriteReservation {
    struct Intent: Equatable {
        let file: UUID
        let reply: String
        let writerEpoch: UUID
        let expiresAtMs: Int64
    }

    let intent: Intent
    private weak var owner: AnyObject?
    private let digest: Data
    private let lock = NSLock()
    private var consumed = false

    init(owner: AnyObject, reply: String, digest: Data, writerEpoch: UUID, expiresAtMs: Int64) {
        self.owner = owner
        self.digest = digest
        intent = Intent(file: UUID(), reply: reply, writerEpoch: writerEpoch, expiresAtMs: expiresAtMs)
    }

    func consume(owner: AnyObject, reply: String, digest: Data, writerEpoch: UUID) -> Bool {
        lock.withLock {
            guard !consumed, self.owner === owner, intent.reply == reply,
                  self.digest == digest, intent.writerEpoch == writerEpoch
            else { return false }
            consumed = true
            return true
        }
    }

    /// Expiry is checked before opening and across protection/write; callers
    /// must also supply a live, native-issued exact intent/lease witness.
    func isFresh(nowMs: Int64) -> Bool {
        nowMs >= 0 && nowMs < intent.expiresAtMs
    }
}
