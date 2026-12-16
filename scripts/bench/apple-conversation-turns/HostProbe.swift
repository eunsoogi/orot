import Foundation
import FoundationModels

/// Local correlation only. A session may serve more than one invocation.
@available(macOS 27.0, *)
struct HostSessionInputs {
    let id = UUID().uuidString
    let instructions: String?
    let tools: [any Tool]
    let route: String
}

/// One SDK generation. Text and tools are held only in memory to count native tokens
/// after the turn; they are never written to the report.
@available(macOS 27.0, *)
final class HostRequestRecord: @unchecked Sendable {
    let index: Int
    let bridgeRequestId: String?
    let session: HostSessionInputs
    let prompt: String
    let schema: GenerationSchema?
    let startedAt = HostProbe.now()
    private let prior: SDKSession.Usage
    private let lock = NSLock()
    private(set) var firstAt: Double?
    private(set) var endedAt: Double?
    private(set) var usage: SDKSession.Usage?
    private(set) var failure: String?
    private var category: String?
    private var previousOutputAt: Double?
    private var longestGapMs = 0.0

    init(index: Int, bridgeRequestId: String?, session: HostSessionInputs, prompt: String, schema: GenerationSchema?, prior: SDKSession.Usage) {
        self.index = index
        self.bridgeRequestId = bridgeRequestId
        self.session = session
        self.prompt = prompt
        self.schema = schema
        self.prior = prior
    }

    func snapshot(_ usage: SDKSession.Usage, changed: Bool) {
        lock.lock(); defer { lock.unlock() }
        guard endedAt == nil else { return }
        self.usage = usage
        guard changed else { return }
        let now = HostProbe.now()
        if let previousOutputAt {
            longestGapMs = max(longestGapMs, now - previousOutputAt)
        } else {
            firstAt = now
        }
        previousOutputAt = now
    }

    func end(_ usage: SDKSession.Usage, error: Error?) {
        lock.lock(); defer { lock.unlock() }
        guard endedAt == nil else { return }
        let now = HostProbe.now()
        endedAt = now
        // Include terminal silence, also for a request that only emitted once.
        if let previousOutputAt {
            longestGapMs = max(longestGapMs, now - previousOutputAt)
        }
        self.usage = usage
        if let error {
            if error is AppleNativeToolGeneration.ResultDelivered {
                category = "result_delivered"
            } else {
                category = error is CancellationError ? "cancelled" : appleFoundationModelsFailureCategory(error)
            }
            failure = error is CancellationError ? "cancelled" : String(describing: type(of: error))
        }
    }

    var finished: Bool {
        lock.lock(); defer { lock.unlock() }
        return endedAt != nil
    }

    /// Count the values actually passed to the SDK, independently of the
    /// app's serialized pieces. Both paths use the shipping SDK helpers.
    func report() async -> [String: Any] {
        var value: [String: Any] = [
            "index": index, "sessionId": session.id, "route": session.route,
            "toolCount": session.tools.count, "startedAt": startedAt,
        ]
        let (firstAt, endedAt, usage, failure, category, gap) = lock.withLock {
            (self.firstAt, self.endedAt, self.usage, self.failure, self.category, self.longestGapMs)
        }
        if let bridgeRequestId {
            value["bridgeRequestId"] = bridgeRequestId
        }
        if let firstAt {
            value["firstTokenAt"] = firstAt
            value["longestGapMs"] = Int(gap.rounded())
        }
        if let endedAt {
            value["endedAt"] = endedAt
        }
        if let category {
            value["failureCategory"] = category
        }
        if let failure {
            value["failure"] = failure
        }
        if let usage {
            // SDK usage accumulates on the session, even after transcript rollback.
            value["usage"] = [
                "input": usage.input.totalTokenCount - prior.input.totalTokenCount,
                "cached": usage.input.cachedTokenCount - prior.input.cachedTokenCount,
                "output": usage.output.totalTokenCount - prior.output.totalTokenCount,
                "reasoning": usage.output.reasoningTokenCount - prior.output.reasoningTokenCount,
            ]
        }
        var native: [String: Any] = [:]
        if let instructions = session.instructions {
            native["instructions"] = try? await AppleNativeTokenCount.instructions(instructions)
        }
        native["prompt"] = try? await AppleNativeTokenCount.prompt(prompt)
        native["tools"] = try? await AppleNativeTokenCount.tools(session.tools)
        native["schema"] = try? await AppleNativeTokenCount.schema(schema)
        value["nativeTokens"] = native
        value["hasSchema"] = schema != nil
        return value
    }
}

@available(macOS 27.0, *)
enum HostProbe {
    @TaskLocal static var bridgeRequestId: String?
    private nonisolated(unsafe) static var records: [HostRequestRecord] = []
    private nonisolated(unsafe) static var opened = 0
    private static let lock = NSLock()
    static let emptyResponse = NSError(domain: "AppleConversationTurnHost", code: 1,
                                       userInfo: [NSLocalizedDescriptionKey: "The SDK stream ended without a snapshot."])

    static func now() -> Double {
        Date().timeIntervalSince1970 * 1000
    }

    static func open(session: HostSessionInputs, prompt: String, schema: GenerationSchema?, prior: SDKSession.Usage) -> HostRequestRecord {
        lock.lock(); defer { lock.unlock() }
        opened += 1
        let record = HostRequestRecord(index: opened, bridgeRequestId: bridgeRequestId, session: session,
                                       prompt: prompt, schema: schema, prior: prior)
        records.append(record)
        return record
    }

    /// Waits for every open SDK generation (including a drained tool continuation) to end,
    /// then counts and releases the finished records.
    static func drain(timeoutMs: Double) async -> [[String: Any]] {
        let deadline = now() + timeoutMs
        while now() < deadline {
            let pending = lock.withLock { records.contains { !$0.finished } }
            if !pending {
                break
            }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        let taken = lock.withLock { () -> [HostRequestRecord] in
            defer { records = [] }
            return records
        }
        var reports: [[String: Any]] = []
        for record in taken {
            await reports.append(record.report())
        }
        return reports
    }
}
