import Foundation

/// Holds at most one session between requests. Every other conversation, a closed
/// conversation and memory pressure drop it. The generation that is using a dropped
/// session keeps its own reference until it ends, and cannot put the session back.
final class AppleKeptSessionSlot<Kept: AnyObject & Sendable>: @unchecked Sendable {
    /// One request's exclusive use. `kept` is nil when the caller has to build a session.
    struct Use: Sendable {
        fileprivate let owner: UUID
        let kept: Kept?
    }

    private let lock = NSLock()
    private let isIdle: @Sendable (Kept) -> Bool
    private var id: String?
    private var kept: Kept?
    private var owner: UUID?
    private var pressure: (any DispatchSourceMemoryPressure)?

    init(isIdle: @escaping @Sendable (Kept) -> Bool) {
        self.isIdle = isIdle
    }

    /// A stopped request can still be unwinding in the SDK. Wait briefly for it, then
    /// replace its session instead of waiting for a producer that may never cooperate.
    func use(_ id: String, wait: Duration = .seconds(2)) async throws -> Use {
        if let ready = try await poll(wait, { self.claim(id) }) {
            return ready
        }
        return replace(id)
    }

    /// Use only the session that already exists. Never builds or replaces one.
    func useExisting(_ id: String, wait: Duration = .seconds(2)) async throws -> Use? {
        guard holds(id), let use = try await poll(wait, { self.claim(id, existing: true) }), use.kept != nil
        else { return nil }
        return use
    }

    /// Returns false when the conversation was closed while this session was being built.
    @discardableResult
    func install(_ value: Kept, for use: Use) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard owner == use.owner else { return false }
        kept = value
        return true
    }

    func finish(_ use: Use, keep: Bool) {
        lock.lock(); defer { lock.unlock() }
        guard owner == use.owner else { return }
        owner = nil
        if !keep {
            id = nil
            kept = nil
        }
    }

    /// Without an id, releases whatever is held.
    func release(_ id: String? = nil) {
        lock.lock(); defer { lock.unlock() }
        guard id == nil || self.id == id else { return }
        self.id = nil
        kept = nil
        owner = nil
    }

    var current: Kept? {
        lock.lock(); defer { lock.unlock() }
        return kept
    }

    func holds(_ id: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return self.id == id && kept != nil
    }

    func releaseUnderMemoryPressure() {
        let source = DispatchSource.makeMemoryPressureSource(eventMask: [.warning, .critical], queue: .global())
        source.setEventHandler { [weak self] in self?.memoryPressureArrived() }
        lock.lock(); pressure = source; lock.unlock()
        source.activate()
    }

    func memoryPressureArrived() {
        release()
    }

    private func claim(_ id: String, existing: Bool = false) -> Use? {
        lock.lock(); defer { lock.unlock() }
        guard owner == nil else { return nil }
        if self.id == id {
            if let kept, !isIdle(kept) {
                return nil
            }
        } else if existing {
            return Use(owner: UUID(), kept: nil)
        } else {
            self.id = id
            kept = nil
        }
        let use = Use(owner: UUID(), kept: kept)
        owner = use.owner
        return use
    }

    private func replace(_ id: String) -> Use {
        lock.lock(); defer { lock.unlock() }
        let use = Use(owner: UUID(), kept: nil)
        self.id = id
        kept = nil
        owner = use.owner
        return use
    }

    private func poll(_ wait: Duration, _ attempt: () -> Use?) async throws -> Use? {
        let end = ContinuousClock.now + wait
        while true {
            try Task.checkCancellation()
            if let use = attempt() {
                return use
            }
            guard ContinuousClock.now < end else { return nil }
            try await Task.sleep(for: .milliseconds(10))
        }
    }
}
