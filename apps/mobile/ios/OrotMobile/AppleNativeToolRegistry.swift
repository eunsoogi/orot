import Foundation

/// Retains producers after their bridge reply, including the gap while JS validates and
/// executes a search. Cancellation addresses the original request even after its slot ends.
final class AppleNativeToolRegistry: @unchecked Sendable {
    static let shared = AppleNativeToolRegistry()
    private let lock = NSLock()
    private var generations: [String: AppleNativeToolGeneration] = [:]

    func run(_ request: [String: Any], requestId: String,
             pageOwner: Data? = nil, protectionEpoch: @escaping () -> String = { "" },
             operation: @escaping (AppleNativeToolGeneration) async throws -> [String: Any]) async throws -> [String: Any]
    {
        let owner = request["dailyOwner"] as? String
        let epoch = request["dailyProtection"] as? String
        let local = request["modelRoute"] == nil
        let bound = request["dailyOwner"] != nil || request["dailyProtection"] != nil
        let admitted = {
            if !bound {
                return true
            }
            return owner?.isEmpty == false && local &&
                epoch?.isEmpty == false && epoch == protectionEpoch()
        }
        try Task.checkCancellation()
        guard admitted() else { throw CancellationError() }
        let previous = try await resumePrevious(request, pageOwner: pageOwner)
        let automatic = request["nativeToolChoice"] as? String != "required" &&
            (request["modelRoute"] as? String ?? "on-device") == "on-device"
        try Task.checkCancellation()
        // Deliver the checked result and exit the obsolete producer first. A fresh
        // conversation reply must not adopt that producer's rolled-back SDK session.
        let reuse = automatic && request["freshLookupSession"] as? Bool != true
        let generation = AppleNativeToolGeneration(
            requestId: requestId, modelRoute: request["modelRoute"] as? String ?? "on-device",
            dailyOwner: owner, pageOwner: pageOwner, stopAfterResult: automatic, handoff: reuse ? previous : nil, admitted: admitted,
        ) { [weak self] in self?.remove(requestId) }
        try register(generation)
        let result = try await generation.start {
            guard admitted() else { throw CancellationError() }
            return try await operation(generation)
        }
        guard admitted(), !Task.isCancelled else {
            generation.cancel()
            throw CancellationError()
        }
        return result
    }

    private func resumePrevious(_ request: [String: Any], pageOwner: Data?) async throws -> AppleNativeToolHandoff? {
        guard let results = request["nativeToolResults"] as? [[String: Any]], let result = results.last else { return nil }
        guard let id = result["toolCallId"] as? String else { throw AppleNativeToolGeneration.failure("Tool result identity was missing.") }
        guard let generation = find(id) else { throw AppleNativeToolGeneration.failure("No pending native callback matches this result.") }
        // Never feed a result admitted for one model into a producer owned by another.
        guard generation.pageOwner == pageOwner, generation.dailyOwner == (request["dailyOwner"] as? String),
              generation.modelRoute == (request["modelRoute"] as? String ?? "on-device")
        else {
            generation.cancel()
            throw AppleNativeToolGeneration.failure("Tool result model route did not match its producer.")
        }
        let calls = (request["nativeToolCalls"] as? [[String: Any]] ?? []).filter { $0["id"] as? String == id }
        guard calls.count == 1, results.filter({ $0["toolCallId"] as? String == id }).count == 1,
              let value = result["result"]
        else {
            generation.cancel()
            throw AppleNativeToolGeneration.failure("Tool results must match one unique assistant call.")
        }
        do { return try await generation.consume(call: calls[0], result: value) }
        catch { generation.cancel(error); throw error }
    }

    func retireAndWait(_ requestId: String, callId: String, deadline: TimeInterval = 2) async -> String {
        guard deadline > 0, deadline <= 2, !Task.isCancelled,
              let task = captureExactRetirement(requestId, callId: callId) else { return "unverified" }
        return await withCheckedContinuation { continuation in
            let receipt = AppleExactDrainReceipt(continuation)
            DispatchQueue.global().asyncAfter(deadline: .now() + deadline) {
                receipt.finish("deadline")
            }
            Task.detached {
                await task.value
                receipt.finish("drained")
            }
        }
    }

    private func captureExactRetirement(_ requestId: String, callId: String) -> Task<Void, Never>? {
        lock.lock()
        let generation = generations[requestId]
        lock.unlock()
        return generation?.finish(.failure(CancellationError()), cancelProducer: true, retireWaitingCall: callId)
    }

    func cancel(_ requestId: String) {
        lock.lock(); let generation = generations[requestId]; lock.unlock()
        generation?.cancel()
    }

    func cancelAll() {
        lock.lock(); let active = Array(generations.values); lock.unlock()
        for generation in active {
            generation.cancel()
        }
    }

    private func register(_ generation: AppleNativeToolGeneration) throws {
        lock.lock(); defer { lock.unlock() }
        guard generations[generation.requestId] == nil, generations.count < 16 else {
            throw AppleNativeToolGeneration.failure("Native generation capacity was exceeded.")
        }
        generations[generation.requestId] = generation
    }

    private func find(_ callId: String) -> AppleNativeToolGeneration? {
        lock.lock(); defer { lock.unlock() }
        return generations.values.first { $0.callId == callId }
    }

    private func remove(_ id: String) {
        lock.lock(); defer { lock.unlock() }
        generations.removeValue(forKey: id)
    }
}

/// The registry owns only an opaque handle between two linked requests. The SDK and
/// test doubles supply the session. Prefix equality is byte-exact, including tool order.
struct AppleNativeToolHandoff: Sendable {
    private let prefix: Data
    private let session: any Sendable
    private let callback: AppleNativeToolCallback

    static func bind<Session: AnyObject & Sendable>(
        generation: AppleNativeToolGeneration, instructions: String, definitions: [[String: Any]],
        callback: AppleNativeToolCallback, canResume: (Session) -> Bool, make: () -> Session,
    ) throws -> Session {
        guard generation.stopAfterResult, !definitions.isEmpty else { return make() }
        let prefix = try JSONSerialization.data(withJSONObject: [instructions, definitions], options: [.sortedKeys])
        if let prior = try generation.exchangeSession(nil), prior.prefix == prefix,
           let held = prior.session as? Session, canResume(held)
        {
            prior.callback.bind(generation)
            _ = try generation.exchangeSession(prior)
            AppleNativeToolTrace.record("sdk_session_continued", generation: generation)
            return held
        }
        let session = make()
        _ = try generation.exchangeSession(Self(prefix: prefix, session: session, callback: callback))
        return session
    }
}

/// Tools belong to the SDK session. Rebind them only after its last response has ended.
/// A weak owner avoids a session -> tool -> generation -> session retain cycle.
final class AppleNativeToolCallback: @unchecked Sendable {
    private let lock = NSLock()
    private weak var owner: AppleNativeToolGeneration?
    private var callsPermitted = true

    /// A kept session keeps its tools declared while one request may not call them.
    var permitsCalls: Bool {
        lock.lock(); defer { lock.unlock() }
        return callsPermitted
    }

    func permitCalls(_ permitted: Bool) {
        lock.lock(); defer { lock.unlock() }
        callsPermitted = permitted
    }

    var generation: AppleNativeToolGeneration? {
        lock.lock(); defer { lock.unlock() }
        return owner
    }

    func bind(_ generation: AppleNativeToolGeneration) {
        lock.lock(); defer { lock.unlock() }
        owner = generation
    }
}

/** Independent deadline never waits for a cancelled SDK task to cooperate. */
private final class AppleExactDrainReceipt: @unchecked Sendable {
    private let lock = NSLock()
    private var completion: CheckedContinuation<String, Never>?
    init(_ completion: CheckedContinuation<String, Never>) {
        self.completion = completion
    }

    func finish(_ outcome: String) {
        lock.lock()
        let exact = completion
        completion = nil
        lock.unlock()
        exact?.resume(returning: outcome)
    }
}
