import Foundation

/// One SDK generation owns one accepted Tool callback; additional proposals are declined. Bridge replies and SDK
/// termination are separate: publishing the accepted call must not release its suspended native producer.
final class AppleNativeToolGeneration: @unchecked Sendable {
    enum FailureCategory: String {
        case requiredToolMissing = "required_tool_missing"
        case callbackConflict = "callback_conflict"
        case toolArguments = "tool_arguments"
        case bridgeState = "bridge_state"
    }

    /// The SDK output hook throws only this marker, after the admitted callback returned. Ordinary producer failures and caller cancellation must still fail the waiting request.
    struct ResultDelivered: Error {}
    enum Phase { case generating, waiting, draining, terminated }
    typealias Response = [String: Any]
    typealias WatchdogScheduler = (DispatchWorkItem, TimeInterval) -> Void
    private let lock = NSLock()
    private var phase = Phase.generating
    private var reply: CheckedContinuation<Response, Error>?
    private var toolResult: CheckedContinuation<String, Error>?
    private var drained: CheckedContinuation<AppleNativeToolHandoff?, Error>?
    private var producer: Task<Void, Never>?
    private var watchdog: DispatchWorkItem?
    private var call: Response?
    private var terminalError: Error?
    private var analysisCallbackCheck: ((String) async throws -> Void)?
    private var handoff: AppleNativeToolHandoff?
    let stopAfterResult: Bool
    private let timeoutSeconds: TimeInterval?
    // Keeps production scheduling on Dispatch while letting lifecycle tests advance deadlines virtually.
    private let watchdogScheduler: WatchdogScheduler
    let requestId: String
    let modelRoute: String
    let pageOwner: Data?
    let dailyOwner: String?
    private let admitted: () -> Bool
    // This is application correlation identity, never an SDK-generated transcript ID.
    let callId: String
    let onTermination: () -> Void

    /// Interactive work ends through caller cancellation; finite watchdogs are explicit opt-ins.
    /// The scheduler seam lets tests exercise deadline behavior without a wall-clock wait.
    init(requestId: String, modelRoute: String = "on-device", dailyOwner: String? = nil, pageOwner: Data? = nil,
         stopAfterResult: Bool = false, handoff: AppleNativeToolHandoff? = nil,
         admitted: @escaping () -> Bool = { true }, timeoutSeconds: TimeInterval? = nil,
         watchdogScheduler: @escaping WatchdogScheduler = { item, interval in
             DispatchQueue.global().asyncAfter(deadline: .now() + interval, execute: item)
         },
         onTermination: @escaping () -> Void)
    {
        self.stopAfterResult = stopAfterResult
        self.handoff = handoff
        self.pageOwner = pageOwner
        self.dailyOwner = dailyOwner
        self.admitted = admitted
        self.requestId = requestId
        self.modelRoute = modelRoute
        self.timeoutSeconds = timeoutSeconds
        self.watchdogScheduler = watchdogScheduler
        callId = requestId + "-bridge-tool-" + UUID().uuidString
        self.onTermination = onTermination
    }

    func start(_ operation: @escaping () async throws -> Response) async throws -> Response {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                lock.lock()
                guard phase == .generating, producer == nil else {
                    lock.unlock(); continuation.resume(throwing: failure("Native generation already ended.")); return
                }
                reply = continuation
                let timeout = timeoutSeconds.map { _ in
                    DispatchWorkItem { [weak self] in
                        self?.cancel(Self.failure("Native tool generation exceeded its deadline."))
                    }
                }
                watchdog = timeout
                producer = Task {
                    do { try await self.finish(.success(operation())) }
                    catch { self.finish(.failure(error)) }
                }
                lock.unlock()
                if let timeout, let timeoutSeconds {
                    watchdogScheduler(timeout, timeoutSeconds)
                }
            }
        } onCancel: { self.cancel(CancellationError()) }
    }

    func invoke(name: String, arguments: [String: Any]) async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            lock.lock()
            if phase == .waiting || phase == .draining {
                lock.unlock()
                // The SDK may propose parallel calls despite the one-at-a-time instruction. Decline extras explicitly without
                // executing them or cancelling the accepted callback. Its producer must exit before the next common-runtime request.
                if ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS") {
                    NSLog("OROT_PROVIDER_DIAGNOSTIC provider=apple category=extra_callback_rejected")
                }
                continuation.resume(returning: #"{"status":"not_executed","reason":"Only one tool call is executed per generation. Request remaining searches in a fresh request."}"#)
                return
            }
            guard phase == .generating, let currentReply = reply else {
                lock.unlock()
                let error = Self.failure("Only one tool callback is permitted in a native generation.", category: .callbackConflict)
                continuation.resume(throwing: error)
                cancel(error)
                return
            }
            let value: Response = ["id": callId, "name": name, "arguments": arguments]
            call = value
            phase = .waiting
            toolResult = continuation
            reply = nil
            lock.unlock()
            currentReply.resume(returning: ["text": "", "toolCalls": [value], "finishReason": "tool_calls"])
        }
    }

    /// Transition before resuming Tool.call so an SDK follow-up callback cannot escape into another JS search while the obsolete response is being discarded.
    @discardableResult
    func consume(call expected: Response, result: Any) async throws -> AppleNativeToolHandoff? {
        let data = try JSONSerialization.data(withJSONObject: result, options: [.fragmentsAllowed, .sortedKeys])
        guard let text = String(data: data, encoding: .utf8) else { throw Self.failure("Invalid tool result encoding.") }
        if let check = try callbackCheck(for: expected) {
            try await check(text)
        }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<AppleNativeToolHandoff?, Error>) in
                lock.lock()
                guard !Task.isCancelled, admitted(), phase == .waiting, let call, NSDictionary(dictionary: call).isEqual(to: expected),
                      let callback = toolResult
                else {
                    let error = terminalError ?? Self.failure("Tool result did not match its pending native callback.")
                    lock.unlock(); continuation.resume(throwing: error); return
                }
                phase = .draining
                drained = continuation
                toolResult = nil
                lock.unlock()
                callback.resume(returning: text)
            }
        } onCancel: { self.cancel(CancellationError()) }
    }

    /// After measuring, keep only admission for this generation's single callback, not content.
    func bindAnalysisCallbackCheck(_ check: @escaping (String) async throws -> Void) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard !Task.isCancelled, admitted(), phase == .generating, analysisCallbackCheck == nil else { return false }
        analysisCallbackCheck = check
        return true
    }

    private func callbackCheck(for expected: Response) throws -> ((String) async throws -> Void)? {
        lock.lock(); defer { lock.unlock() }
        guard let analysisCallbackCheck else { return nil }
        guard !Task.isCancelled, admitted(), phase == .waiting, let call,
              NSDictionary(dictionary: call).isEqual(to: expected), toolResult != nil
        else { throw CancellationError() }
        return analysisCallbackCheck
    }

    /// Only a matched result can transfer the session. A cancelled generation releases its reference, even if the SDK is still unwinding a callback.
    func exchangeSession(_ value: AppleNativeToolHandoff?) throws -> AppleNativeToolHandoff? {
        lock.lock(); defer { lock.unlock() }
        guard !Task.isCancelled, admitted(), phase == .generating else { throw CancellationError() }
        defer { handoff = value }
        return handoff
    }

    /// Stop at the SDK output boundary, never on a parallel proposal while the accepted
    /// callback is still waiting for the runtime. Required mode drains its acknowledgement.
    func didReturnToolOutput() throws {
        lock.lock(); defer { lock.unlock() }
        guard !Task.isCancelled, admitted(), phase != .terminated else { throw CancellationError() }
        if stopAfterResult, phase == .draining {
            throw ResultDelivered()
        }
    }

    func permitsSnapshot() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return phase == .generating
    }

    func hasInvokedTool() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return call != nil
    }

    func cancel(_ error: Error = CancellationError()) {
        finish(.failure(error), cancelProducer: true)
    }

    @discardableResult
    func finish(_ result: Result<Response, Error>, cancelProducer: Bool = false,
                retireWaitingCall expected: String? = nil) -> Task<Void, Never>?
    {
        lock.lock()
        guard phase != .terminated else { lock.unlock(); return nil }
        if let expected, !(cancelProducer && phase == .waiting && toolResult != nil &&
            callId == expected && dailyOwner == nil && modelRoute == "on-device" &&
            !stopAfterResult && admitted() && producer != nil)
        {
            lock.unlock(); return nil
        }
        let previous = phase
        phase = .terminated
        let stopped: Bool = if case .failure(is ResultDelivered) = result {
            previous == .draining && stopAfterResult && !cancelProducer
        } else {
            false
        }
        let next = stopped ? handoff : nil
        handoff = nil
        if case let .failure(error) = result, !stopped {
            terminalError = error
        }
        let pendingReply = reply
        let pendingTool = toolResult
        let pendingDrain = drained
        let task = producer
        reply = nil; toolResult = nil; drained = nil; producer = nil; call = nil
        analysisCallbackCheck = nil
        watchdog?.cancel(); watchdog = nil
        lock.unlock()
        if stopped {
            AppleNativeToolTrace.record("sdk_generation_stopped_after_result", generation: self)
        } else if case .failure = result {
            AppleNativeToolTrace.record(cancelProducer ? "generation_cancelled" : "sdk_generation_failed", generation: self)
        }
        if cancelProducer {
            task?.cancel()
        }
        onTermination()
        pendingReply?.resume(with: result)
        pendingTool?.resume(throwing: terminalError ?? Self.failure("SDK ended before receiving its tool result."))
        if previous == .draining {
            pendingDrain?.resume(with: stopped ? .success(next) : result.map { _ in nil })
        }
        return task
    }

    private func failure(_ message: String) -> NSError {
        Self.failure(message)
    }

    static func failure(_ message: String, category: FailureCategory = .bridgeState) -> NSError {
        NSError(domain: "AppleFoundationModels", code: 1,
                userInfo: [NSLocalizedDescriptionKey: message, "code": "GENERATION_FAILED", "diagnosticCategory": category.rawValue])
    }
}
