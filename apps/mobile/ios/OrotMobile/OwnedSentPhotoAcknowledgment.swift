import Foundation

/// Dormant bridge seam. The native picker supplies the already normalized JPEG,
/// and the exact native launched photo slot alone can receive the original bytes.
/// No method is exported to JS, and the pending bytes are never written to disk.
final class OwnedSentPhotoAcknowledgment {
    enum Delivery {
        case nonterminal
        case completed
        case failed
    }

    final class Completed {
        let jpeg: Data
        let reply: String
        private let lock = NSLock()
        private var reserved = false

        fileprivate init(jpeg: Data, reply: String) {
            self.jpeg = jpeg
            self.reply = reply
        }

        func reserve(reply: String) -> Bool {
            lock.withLock {
                guard !reserved, self.reply == reply else { return false }
                reserved = true
                return true
            }
        }
    }

    struct Claim {
        fileprivate let nonce: UUID
        fileprivate let token: UUID
    }

    private struct Pending {
        let nonce: UUID
        let owner: AnyObject
        let jpeg: Data
        var send: Send?
    }

    private struct Send {
        let token: UUID
        let slot: AnyObject
        let reply: String
    }

    private let lock = NSLock()
    private var pending: Pending?

    /// Caller is the ImageIO picker completion before exposing the transient preview.
    func mint(normalizedJPEG: Data, owner: AnyObject, current: () -> Bool) -> UUID? {
        lock.withLock {
            guard current(), (1 ... 2 * 1024 * 1024).contains(normalizedJPEG.count) else { return nil }
            let nonce = UUID()
            pending = Pending(nonce: nonce, owner: owner, jpeg: normalizedJPEG, send: nil)
            return nonce
        }
    }

    /// Caller passes the *decoded bytes that will actually dispatch* after the
    /// existing photo approval, exact account/model admission and registry registration.
    func claim(nonce: UUID, owner: AnyObject, slot: AnyObject, reply: String, decodedJPEG: Data,
               authorized: () -> Bool) -> Claim?
    {
        lock.withLock {
            guard let candidate = pending, candidate.nonce == nonce, candidate.owner === owner,
                  candidate.send == nil, authorized(), candidate.jpeg == decodedJPEG else { return nil }
            let token = UUID()
            pending?.send = Send(token: token, slot: slot, reply: reply)
            return Claim(nonce: nonce, token: token)
        }
    }

    /// Future wiring supplies delivery from the checked native lifecycle delivery
    /// callback, not from terminal reservation, JS, or an echoed payload. Auth
    /// callbacks are synchronous and must not reenter this owner.
    func consume(_ claim: Claim, owner: AnyObject, deliveredSlot: AnyObject,
                 delivery: Delivery, current: () -> Bool) -> Completed?
    {
        lock.withLock {
            guard delivery != .nonterminal,
                  let candidate = pending, let send = candidate.send,
                  candidate.nonce == claim.nonce, send.token == claim.token,
                  candidate.owner === owner, send.slot === deliveredSlot else { return nil }
            pending = nil // Failure, retirement and success all consume the exact grant.
            return delivery == .completed && current() ? Completed(jpeg: candidate.jpeg, reply: send.reply) : nil
        }
    }

    /// Picker replacement, cancellation, lock, or lost route retires only its own bytes.
    func retire(owner: AnyObject) {
        lock.withLock {
            if pending?.owner === owner {
                pending = nil
            }
        }
    }
}
