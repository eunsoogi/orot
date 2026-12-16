import CryptoKit
import Foundation

/// Logical route retirement runs synchronously on the React executor. Never
/// enqueue a revocation behind the presentation it is intended to prevent.
final class SavedMemoryShareLifetime: @unchecked Sendable {
    private let lock = NSRecursiveLock()
    private var active: String?
    private var invalid = false

    func begin() -> String? {
        lock.withLock {
            guard !invalid, active == nil else { return nil }
            let token = UUID().uuidString
            active = token
            return token
        }
    }

    @discardableResult
    func end(_ token: String) -> Bool {
        lock.withLock {
            guard active == token else { return false }
            active = nil
            return true
        }
    }

    func invalidate() {
        lock.withLock {
            invalid = true
            active = nil
        }
    }

    /// Only the final bounded native handoff is serialized with cancellation.
    /// Never wait on the JS executor or start a database read inside this lock.
    func whileCurrent(_ token: String, _ run: () -> Bool) -> Bool {
        lock.withLock { active == token && run() && active == token }
    }
}

/// Immutable selection. A successful preview never caches a body or authorizes
/// a later delivery. Both gates independently read the native primary.
@MainActor
final class SavedMemoryShareAccess {
    typealias Read = (_ inspect: (String) -> Bool) -> Bool
    private let lifetime: SavedMemoryShareLifetime
    private let token: String
    private let digest: String
    private let current: () -> Bool
    private let read: Read
    /// Starting the chooser is not UIKit's confirmation that it is visible.
    private enum Phase { case ready, presenting, presented, retired }
    private var phase = Phase.ready
    private var reading = false
    private(set) var delivered = false

    var isPresented: Bool {
        phase == .presented
    }

    init(lifetime: SavedMemoryShareLifetime, token: String, digest: String,
         current: @escaping () -> Bool, read: @escaping Read)
    {
        self.lifetime = lifetime
        self.token = token
        self.digest = digest
        self.current = current
        self.read = read
    }

    private func authorized(_ live: () -> Bool, _ publish: (String) -> Bool) -> Bool {
        guard live(), current(), lifetime.whileCurrent(token, { true }) else { return false }
        reading = true
        defer { reading = false }
        let accepted = read { body in
            // The display fingerprint can veto a mismatch. Only the native
            // reader supplies bytes, including line breaks and Unicode form.
            guard !body.isEmpty,
                  SHA256.hash(data: Data(body.utf8)).map({ String(format: "%02x", $0) }).joined() == digest
            else { return false }
            return lifetime.whileCurrent(token) { live() && current() && publish(body) }
        }
        return accepted && live() && current() && lifetime.whileCurrent(token) { true }
    }

    func present(_ start: () -> Bool) -> Bool {
        guard phase == .ready else { return false }
        phase = .presenting
        // UIKit may confirm synchronously from inside start().
        guard authorized({ phase == .presenting || phase == .presented }, { _ in start() }) else {
            retire()
            return false
        }
        return true
    }

    /// UIKit finished presenting the chooser. Reads nothing and serves nothing;
    /// only a live presenting attempt advances, so a retired one stays retired.
    func confirmPresentation() -> Bool {
        guard phase == .presenting else { return false }
        guard current(), lifetime.whileCurrent(token, { true }) else {
            retire()
            return false
        }
        phase = .presented
        return true
    }

    /// Discovery before confirmation and a request re-entering the primary
    /// read are declined without a read and without consuming the attempt.
    func item() -> String? {
        var result: String?
        guard phase == .presented, !reading else { return nil }
        guard authorized({ phase == .presented }, { body in result = body; return true }) else {
            retire()
            return nil
        }
        delivered = true
        return result
    }

    func retire() {
        phase = .retired
        lifetime.end(token)
    }
}
