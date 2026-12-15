import Foundation
import FoundationModels

/// One SDK generation. Text and tools are held only in memory to count native tokens
/// after the turn; they are never written to the report.
@available(macOS 27.0, *)
final class HostRequestRecord: @unchecked Sendable {
    let index: Int
    let bridgeRequestId: String?
    let route: String
    let instructions: String?
    let tools: [any Tool]
    private let lock = NSLock()
    private(set) var prompt: String?
    private(set) var schema: GenerationSchema?
    private(set) var startedAt: Double?
    private(set) var firstAt: Double?
    private(set) var endedAt: Double?
    private(set) var usage: SDKSession.Usage?
    private(set) var failure: String?

    init(index: Int, bridgeRequestId: String?, route: String, instructions: String?, tools: [any Tool]) {
        self.index = index
        self.bridgeRequestId = bridgeRequestId
        self.route = route
        self.instructions = instructions
        self.tools = tools
    }

    func begin(prompt: String, schema: GenerationSchema?) {
        lock.lock(); defer { lock.unlock() }
        self.prompt = prompt
        self.schema = schema
        startedAt = HostProbe.now()
    }

    func snapshot(_ usage: SDKSession.Usage) {
        lock.lock(); defer { lock.unlock() }
        if firstAt == nil {
            firstAt = HostProbe.now()
        }
        self.usage = usage
    }

    func end(_ usage: SDKSession.Usage, error: Error?) {
        lock.lock(); defer { lock.unlock() }
        guard endedAt == nil else { return }
        endedAt = HostProbe.now()
        self.usage = usage
        if let error {
            failure = error is CancellationError ? "cancelled" : String(describing: type(of: error))
        }
    }

    var finished: Bool {
        lock.lock(); defer { lock.unlock() }
        return endedAt != nil || startedAt == nil
    }

    /// Native counts use the same SDK calls as the bridge's opt-in context diagnostic.
    func report() async -> [String: Any] {
        let model = SystemLanguageModel.default
        var value: [String: Any] = ["index": index, "route": route, "toolCount": tools.count]
        let (prompt, schema, startedAt, firstAt, endedAt, usage, failure) = lock.withLock {
            (self.prompt, self.schema, self.startedAt, self.firstAt, self.endedAt, self.usage, self.failure)
        }
        if let bridgeRequestId {
            value["bridgeRequestId"] = bridgeRequestId
        }
        if let startedAt {
            value["startedAt"] = startedAt
        }
        if let firstAt {
            value["firstTokenAt"] = firstAt
        }
        if let endedAt {
            value["endedAt"] = endedAt
        }
        if let failure {
            value["failure"] = failure
        }
        if let usage {
            value["usage"] = [
                "input": usage.input.totalTokenCount, "cached": usage.input.cachedTokenCount,
                "output": usage.output.totalTokenCount, "reasoning": usage.output.reasoningTokenCount,
            ]
        }
        var native: [String: Any] = [:]
        if let instructions {
            native["instructions"] = try? await model.tokenCount(for: Instructions(instructions))
        }
        if let prompt {
            native["prompt"] = try? await model.tokenCount(for: Prompt(prompt))
        }
        native["tools"] = tools.isEmpty ? 0 : try? await model.tokenCount(for: tools)
        native["schema"] = schema == nil ? 0 : try? await model.tokenCount(for: schema!)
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

    static func open(instructions: String?, tools: [any Tool], route: String) -> HostRequestRecord {
        lock.lock(); defer { lock.unlock() }
        opened += 1
        let record = HostRequestRecord(index: opened, bridgeRequestId: bridgeRequestId, route: route,
                                       instructions: instructions, tools: tools)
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
        for record in taken where record.startedAt != nil {
            await reports.append(record.report())
        }
        return reports
    }
}
