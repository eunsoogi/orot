import Foundation

/// Fixed non-data responses; neither a rejected tool name nor arguments are returned.
enum LiveFaultAnswer: String, CaseIterable {
    case toolNotOffered = "tool_not_offered"
    case invalidArguments = "invalid_arguments"
    case conflictingCallID = "conflicting_call_id"
    case multipleCalls = "one_call_at_a_time"

    /// The existing interrupted-answer ledger capacity, not a tool execution allowance.
    static let maximumIDs = 64

    var wire: String {
        #"{"reason":"\#(rawValue)","status":"not_run"}"#
    }
}

/// Typed native adapter for one response's several outputs. Tool results need a trusted
/// proof source, which the app does not configure; the app only answers calls it did not run.
@MainActor
final class LiveNativeResultBatch {
    struct Owner: Equatable {
        let call: String
        let session: String
        let epoch: UUID
        let delegation: String
        let response: String
        let recipient: Recipient
    }

    /// Capture the authority's exact owned output, not a caller-supplied proof ID.
    @MainActor
    final class Proof {
        let owner: Owner
        let function: String
        let text: String
        let kind: LiveNativeResultDispatchAuthority.ResultKind
        private let sourceCurrent: (Owner, String, Data) -> Bool
        private let release: () -> Void
        private(set) var reserved = false, retired = false

        init(owner: Owner, function: String, text: String, kind: LiveNativeResultDispatchAuthority.ResultKind,
             sourceCurrent: @escaping (Owner, String, Data) -> Bool, release: @escaping () -> Void)
        {
            self.owner = owner; self.function = function; self.text = text; self.kind = kind
            self.sourceCurrent = sourceCurrent; self.release = release
        }

        func check() -> Bool {
            !retired && sourceCurrent(owner, function, Data(text.utf8)) && !retired
        }

        fileprivate func reserve() {
            reserved = true
        }

        func retire(reservedByBatch: Bool) {
            guard !retired, reserved == reservedByBatch else { return }
            retired = true; release()
        }
    }

    enum Frame: Equatable {
        case output(function: String, text: String)
        case continuation
    }

    nonisolated let continuationDelegation: String?
    /// The calls belong to a question that was left, so nothing asks the model to go on.
    nonisolated let answersOnly: Bool
    private let continuation: String
    private let acknowledgesContinuation: () -> Void
    private var queued = false
    var frameCount: Int {
        outputs.count + (answersOnly ? 0 : 1)
    }

    private let owner: Owner
    private let owns: (Owner) -> Bool
    private let outputs: [Proof]
    private var next = 0
    private var pending: UUID?
    private var terminal = false

    init?(owner: Owner, functions: [String], outputs: [Proof], continuation: String? = nil, answersOnly: Bool = false,
          acknowledgesContinuation: @escaping () -> Void = {}, extendedFaultAnswers: Bool = false, owns: @escaping (Owner) -> Bool)
    {
        let upper = extendedFaultAnswers ? LiveFaultAnswer.maximumIDs : 8
        guard (1 ... upper).contains(outputs.count),
              !extendedFaultAnswers || outputs.allSatisfy({ proof in
                  proof.kind == .aggregate && LiveFaultAnswer.allCases.contains(where: { $0.wire == proof.text })
              }), functions == outputs.map(\.function),
              [owner.call, owner.session, owner.delegation, owner.response].allSatisfy(RealtimeVoiceToolLease.validID),
              functions.allSatisfy(RealtimeVoiceToolLease.validID), Set(functions).count == functions.count,
              Set(outputs.map(ObjectIdentifier.init)).count == outputs.count,
              outputs.allSatisfy({ $0.owner == owner && (!$0.reserved && !$0.retired) }),
              owns(owner), outputs.allSatisfy({ $0.kind.allows($0.text) && $0.check() }), owns(owner)
        else { return nil }
        self.owner = owner
        self.answersOnly = answersOnly
        self.continuation = continuation ?? UUID().uuidString
        continuationDelegation = continuation == nil ? nil : owner.delegation
        self.acknowledgesContinuation = acknowledgesContinuation
        self.outputs = outputs
        self.owns = owns
    }

    func reserveWireFrames() -> [[String: Any]]? {
        guard !queued, current(), !terminal, !queued, outputs.allSatisfy({ !$0.reserved && !$0.retired }) else { return nil }
        outputs.forEach { $0.reserve() }
        queued = true
        let answers: [[String: Any]] = outputs.map { output in
            ["type": "response.item.create", "event_id": UUID().uuidString,
             "item": ["type": "function_call_output", "call_id": output.function, "output": output.text]]
        }
        return answersOnly ? answers : answers + [["type": "response.create", "event_id": continuation]]
    }

    func matches(_ function: String, text: String, at index: Int) -> Bool {
        outputs.indices.contains(index) && outputs[index].function == function && Data(outputs[index].text.utf8) == Data(text.utf8)
    }

    /// Call only at the oldest FIFO write's real synchronous handoff.
    /// The continuation cannot overtake an unacknowledged output.
    func submit(_ send: (Frame, UUID) -> Bool) -> Bool {
        guard queued, !terminal, pending == nil else { return false }
        guard current(), !terminal, pending == nil else { retire(); return false }
        let receipt = UUID()
        pending = receipt
        let frame: Frame = next == outputs.count ? .continuation : .output(function: outputs[next].function, text: outputs[next].text)
        if send(frame, receipt) {
            return true
        }
        retire()
        return false
    }

    func complete(_ receipt: UUID, succeeded: Bool) -> Bool {
        guard !terminal, pending == receipt else { return false }
        guard succeeded, current(), !terminal, pending == receipt else { retire(); return false }
        pending = nil
        next += 1
        if next == frameCount {
            finish(acknowledged: true)
        }
        return true
    }

    func retire() {
        finish(acknowledged: false)
    }

    var isUnsent: Bool {
        !terminal && pending == nil && next == 0
    }

    /// Take the whole batch back while no frame was handed over. The socket drops its queued frames.
    func withdraw() -> Bool {
        guard isUnsent else { return false }
        retire()
        return true
    }

    private func finish(acknowledged: Bool) {
        guard !terminal else { return }
        terminal = true
        pending = nil
        if acknowledged {
            acknowledgesContinuation()
        }
        outputs.forEach { $0.retire(reservedByBatch: queued) }
    }

    private func current() -> Bool {
        owns(owner) && outputs.allSatisfy { $0.check() } && owns(owner)
    }
}

/// The last `response.create` was written, after one result or several answers. Only this opens the next round.
final class LiveSerialReceipt {
    var observe: (() -> Void)?
    var isConfirmed = false {
        didSet {
            if isConfirmed {
                observe?()
            }
        }
    }
}

extension LiveResponsesAdmission {
    /// Sent for every call of a response that asked for several. It carries no record and
    /// lets the model ask again, one tool at a time, with each tool's usual checks.
    static let notRun = LiveFaultAnswer.multipleCalls.wire

    /// The service rejects a continuation while any call lacks an output, so answer them
    /// all in one ordered batch. The receipt then reopens the call for its next request.
    /// Without a continuation the answers only close calls of a question that was left.
    func queueAnswers(_ answers: [(request: Request, text: String)], continuation: String?, current: @escaping () -> Bool,
                      send: (@MainActor (LiveNativeResultBatch) -> Bool)?, extendedFaultAnswers: Bool = false) -> LiveNativeResultBatch?
    {
        guard let send, let serialV3, let first = answers.first?.request, Thread.isMainThread else { return nil }
        return MainActor.assumeIsolated {
            // No grant is consulted: nothing was read, and `current` still pins the exact call.
            let recipient = LiveNativeResultBatch.Recipient(provider: "", model: backendModel, accountEpoch: "", grantGeneration: "")
            let owner = LiveNativeResultBatch.Owner(call: first.owner.callID, session: first.owner.sessionID, epoch: first.owner.epoch,
                                                    delegation: first.delegationID, response: first.responseID, recipient: recipient)
            let requests = answers.map(\.request)
            let outputs = answers.map {
                LiveNativeResultBatch.Proof(owner: owner, function: $0.request.functionID, text: $0.text, kind: .aggregate,
                                            sourceCurrent: { _, _, _ in true }, release: {})
            }
            guard let batch = LiveNativeResultBatch(owner: owner, functions: requests.map(\.functionID), outputs: outputs, continuation: continuation, answersOnly: continuation == nil,
                                                    acknowledgesContinuation: {
                                                        if continuation != nil {
                                                            serialV3.acknowledgeBatch(requests)
                                                        }
                                                    }, extendedFaultAnswers: extendedFaultAnswers, owns: { _ in current() })
            else { return nil }
            guard send(batch) else { batch.retire(); return nil }
            return batch
        }
    }
}

extension LiveNativeResultBatch {
    /// Destination from the app-owned grant, kept local to the protected batch.
    struct Recipient: Equatable {
        let provider: String
        let model: String
        let accountEpoch: String
        let grantGeneration: String

        func matches(_ backendModel: String) -> Bool {
            model == backendModel &&
                [provider, accountEpoch, grantGeneration].allSatisfy(RealtimeVoiceToolLease.validID)
        }
    }

    struct PreparedOutput {
        let id: String
        let output: String
    }
}
