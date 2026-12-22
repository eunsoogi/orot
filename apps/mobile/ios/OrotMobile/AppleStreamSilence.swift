import Foundation

/// Ends one streamed answer when its text stops changing after it started. Waiting for
/// the first text has no limit here: a cold model may take long to read its input.
final class AppleStreamSilence: @unchecked Sendable {
    struct Expired: Error {}

    private let limit: Duration
    private let lock = NSLock()
    private var text: String?
    private var changedAt: ContinuousClock.Instant?

    /// The longest gap in a completed answer was about one second on a busy Mac.
    init(limit: Duration = .seconds(5)) {
        self.limit = limit
    }

    func received(_ next: String) {
        lock.lock(); defer { lock.unlock() }
        guard next != text else { return }
        text = next
        changedAt = .now
    }

    func run(watched: Bool, _ body: @escaping () async throws -> String) async throws -> String {
        guard watched else { return try await body() }
        lock.withLock { changedAt = nil }
        return try await withThrowingTaskGroup(of: String?.self) { group in
            nonisolated(unsafe) let body = body
            group.addTask { try await body() }
            group.addTask {
                while !self.isSilent {
                    try await Task.sleep(for: .milliseconds(250))
                }
                return nil
            }
            defer { group.cancelAll() }
            // The group waits for the stopped answer, so the session is idle again.
            guard let first = try await group.next(), let answer = first else { throw Expired() }
            return answer
        }
    }

    private var isSilent: Bool {
        lock.lock(); defer { lock.unlock() }
        guard let changedAt else { return false }
        return ContinuousClock.now - changedAt > limit
    }
}
