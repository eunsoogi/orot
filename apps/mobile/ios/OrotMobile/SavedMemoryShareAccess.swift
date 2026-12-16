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
    private var presented = false
    private(set) var delivered = false

    init(lifetime: SavedMemoryShareLifetime, token: String, digest: String,
         current: @escaping () -> Bool, read: @escaping Read)
    {
        self.lifetime = lifetime
        self.token = token
        self.digest = digest
        self.current = current
        self.read = read
    }

    private func authorized(_ publish: (String) -> Bool) -> Bool {
        guard current(), lifetime.whileCurrent(token, { true }) else { return false }
        let accepted = read { body in
            // The display fingerprint can veto a mismatch. Only the native
            // reader supplies bytes, including line breaks and Unicode form.
            guard !body.isEmpty,
                  SHA256.hash(data: Data(body.utf8)).map({ String(format: "%02x", $0) }).joined() == digest
            else { return false }
            return lifetime.whileCurrent(token) { current() && publish(body) }
        }
        return accepted && current() && lifetime.whileCurrent(token) { true }
    }

    func present(_ start: () -> Bool) -> Bool {
        guard !presented else { return false }
        guard authorized({ _ in start() }) else {
            lifetime.end(token)
            return false
        }
        presented = true
        return true
    }

    func item() -> String? {
        var result: String?
        guard presented else { return nil }
        guard authorized({ body in result = body; return true }) else {
            lifetime.end(token)
            return nil
        }
        delivered = true
        return result
    }
}
