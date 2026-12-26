import Foundation

/// Settle an unambiguous owned Live response under the app admission. Legacy Realtime cannot use this port.
final class LiveResponsesToolBridge {
    typealias Owner = LiveResponsesAdmission.Owner
    typealias Request = LiveResponsesAdmission.Request
    typealias Send = ([[String: Any]], @escaping () -> Bool, LiveNativeResultDispatchAuthority.Ticket?) -> Void

    let admission: LiveResponsesAdmission
    private let registry: LiveNativeToolRegistry
    private let discard: () -> Void; let attribution: LiveContinuationAudioAttribution?
    let sendBatch: (@MainActor (LiveNativeResultBatch) -> Bool)?
    var owner: Owner?
    var delegation: (id: String, response: String, offset: Int, timestamp: DispatchTime?)?
    private(set) var pending: [Request] = [], indexed: LiveCompletedFunctionSet?
    private var received: [String: ManagedToolEventReceipt] = [:]
    private var skippedResponses = Set<String>()
    var interruptions = LiveInterruptedRounds()
    var isSuspendedForMute = false
    /// Several calls in one response, or speech before the app was asked: none runs without a proof source.
    private var answersNotRun: Bool {
        (pending.count > 1 || interruptions.round.withdrawn) && indexed == nil && admission.serialV3 != nil
    }

    private var created = false
    private(set) var spent = false
    private var progress = 0
    private var cycle: UUID?
    private var issuedContinuation: String?
    var incomingContinuation: String?, emptyTerminal = false, approvalSettled = false
    private(set) var retired = false
    var cancel: (() -> Void)?
    init(admission: LiveResponsesAdmission, registry: LiveNativeToolRegistry,
         attribution: LiveContinuationAudioAttribution? = nil,
         sendBatch: (@MainActor (LiveNativeResultBatch) -> Bool)? = nil, discard: @escaping () -> Void)
    {
        self.admission = admission; self.registry = registry; self.attribution = attribution; self.sendBatch = sendBatch; self.discard = discard
        indexed = admission.serialV3 != nil && admission.canQueueProofBatch && sendBatch != nil ? .init() : nil
        admission.serialV3?.receipt.observe = { [weak self] in self?.receiptConfirmed() }
        admission.serialV3?.interruptedSaves.observe = { [weak self] in self?.settleOwed($0, $1) }
    }

    func ownsCompleted(_ request: Request) -> Bool {
        !retired && (!isSuspendedForMute || finishesMutedWrite) && spent && owner == request.owner && delegation?.id == request.delegationID &&
            delegation?.response == request.responseID && pending.contains(request)
    }

    func retire() {
        guard !retired else { return }
        retired = true
        admission.retireDispatch?()
        received.removeAll(); indexed = nil; interruptions = .init()
        let stop = cancel
        cancel = nil
        stop?(); discard(); attribution?.retire()
    }

    func receive(_ envelope: [String: Any], owner: Owner, current: @escaping () -> Bool, send: @escaping Send) {
        guard !isSuspendedForMute else { return }
        guard !retired, current(), admission.backendAllowed() else { retire(); return }
        guard self.owner == nil || self.owner == owner else { retire(); return }
        self.owner = owner
        if waitsForReceipt(envelope, replay: { [weak self] in self?.receive(envelope, owner: owner, current: current, send: send) }) {
            return
        }
        if envelope["type"] as? String == "response.event", let old = envelope["delegation_id"] as? String, isSetAside(old) {
            answerLateCall(envelope); return
        }
        if delegation == nil, envelope["type"] as? String == "session.input_transcript.delta" {
            return
        }
        guard let id = envelope["event_id"] as? String, RealtimeVoiceToolLease.validID(id) else { return }
        let observed = indexed?.receipt(envelope) ?? registry.receipt(for: envelope, owner: owner, delegation: delegation.map { ($0.id, $0.response) }, retiredSpeech: interruptions.retiredBySpeech, prior: received[id])
        if let prior = received[id] {
            guard prior.matches(observed) else { retire(); return }
            return
        }
        if admission.serialV3 != nil, received.count >= 4096 {
            retire(); return
        }
        received[id] = observed
        if envelope["type"] as? String == "session.delegation.created" {
            guard let (delegationID, responseID, offset) = Self.openedDelegation(envelope), !skippedResponses.contains(responseID),
                  !interruptions.setAside.contains(delegationID) else { return }
            makeWay(for: delegationID)
            if let serial = admission.serialV3 {
                switch serial.reserve(owner, delegationID, responseID, offset, emptyTerminal) {
                case .replay: return
                case .deny: retire(); return
                case .allow:
                    delegation = (delegationID, responseID, offset, LiveManagedToolLatency.start())
                    incomingContinuation = nil; resetRound()
                    return
                }
            }
            if let delegation, delegation.id != delegationID || delegation.response != responseID {
                retire()
            } else if delegation == nil {
                delegation = (delegationID, responseID, offset, LiveManagedToolLatency.start())
            }
            return
        }
        guard let delegation else { return }
        // New speech can revoke this local operation, never authorize it or cancel server work.
        if envelope["type"] as? String == "session.input_transcript.delta",
           let start = envelope["start_ms"] as? Int, start > delegation.offset,
           admission.serialV3?.allowsFreshSpeech(emptyTerminal) != true
        {
            interruptBySpeech(current: current, send: send); return
        }
        if Self.foreignResponseCreated(envelope, delegation.id) {
            retire(); return
        }
        if spent, let serial = admission.serialV3, let response = Self.successorResponse(envelope, delegation.id, delegation.response) {
            guard RealtimeVoiceToolLease.validID(response), !skippedResponses.contains(response) else { return }
            guard let issuedContinuation, envelope["client_event_id"] as? String == issuedContinuation
            else { skippedResponses.insert(response); serial.rejectUnlinked(retire); return }
            guard serial.resume(owner, delegation.id, response)
            else { retire(); return }
            self.delegation = (delegation.id, response, delegation.offset, LiveManagedToolLatency.start())
            incomingContinuation = issuedContinuation; attribution?.observeResponseCreated(delegationID: delegation.id, continuationID: issuedContinuation, responseID: response)
            resetRound()
            created = true
            return
        }
        if let incomingContinuation, !(spent && admission.serialV3?.allowsFreshSpeech(false) == true),
           !Self.matchesContinuation(envelope, delegation.id, incomingContinuation)
        {
            retire(); return
        }
        guard !spent, envelope["type"] as? String == "response.event",
              envelope["delegation_id"] as? String == delegation.id,
              let event = envelope["event"] as? [String: Any], let type = event["type"] as? String else { return }
        if type == "response.created" {
            guard let response = event["response"] as? [String: Any],
                  response["id"] as? String == delegation.response else { retire(); return }
            created = true
            return
        }
        guard created else { return }
        guard indexed?.observe(envelope, event: event, type: type, response: delegation.response) != false else { retire(); return }
        if type == "response.output_item.done", let item = event["item"] as? [String: Any] {
            if item["type"] as? String == "message" || item["type"] as? String == "reasoning" {
                return
            }
            guard let request = registry.request(item, owner: owner, delegationID: delegation.id, responseID: delegation.response)
            else { retire(); return }
            if let previous = pending.first(where: { $0.functionID == request.functionID }) {
                return previous == request ? () : retire()
            }
            guard pending.isEmpty || ((admission.canQueueProofBatch || admission.serialV3 != nil) && sendBatch != nil && pending.count < 8),
                  admission.serialV3?.rememberFunction(request.functionID) != false else { retire(); return }
            pending.append(request)
            return
        }
        guard let response = event["response"] as? [String: Any], response["id"] as? String == delegation.response
        else { return }
        switch (type, response["status"] as? String) {
        case ("response.failed", "failed"), ("response.incomplete", "incomplete"):
            retire(); return
        case ("response.completed", "completed") where !pending.isEmpty:
            guard let owned = indexed == nil ? pending : indexed?.completedRequests(pending) else { retire(); return }
            pending = owned
        case ("response.completed", "completed") where admission.serialV3 != nil && pending.isEmpty:
            emptyTerminal = true; spent = true
            return
        default:
            return
        }
        spent = true
        LiveManagedToolLatency.finish(.delegationToToolTerminal, since: delegation.timestamp)
        guard pending.allSatisfy(admission.mayRun), current(), admission.backendAllowed() else { retire(); return }
        if answersNotRun {
            answerNotRun(current: current, send: send); return
        }
        let expectedCycle = cycle
        cancel = admission.approve(pending, LiveManagedToolLatency.queuedApproval(admission.observeTiming) { [weak self] granted, timing in
            guard let self, !retired, cycle == expectedCycle, !approvalSettled else { return }
            approvalSettled = true
            cancel = nil
            guard granted, current(), admission.backendAllowed() else { retire(); return }
            runBatch([], current: current, send: send, timing: timing)
        })
    }

    func resetRound() {
        interruptions.round = .init(); pending.removeAll(); indexed = indexed.map { _ in LiveCompletedFunctionSet() }
        issuedContinuation = nil; cycle = UUID()
        created = false; spent = false; approvalSettled = false; emptyTerminal = false; progress = 0
    }

    func runBatch(_ results: [(Request, String)], current: @escaping () -> Bool, send: @escaping Send,
                  timing: LiveManagedToolLatency.ApprovalTiming? = nil)
    {
        guard !retired, current(), admission.backendAllowed() else { retire(); return }
        if results.count == pending.count {
            if waitsForSaves({ [weak self] in self?.runBatch(results, current: current, send: send) }) {
                return
            }
            let expected = pending, expectedCycle = cycle, notRun = answersNotRun
            let permitted = { [weak self] in
                guard let self, !retired, current(), admission.backendAllowed() else { return false }
                return results.allSatisfy { notRun ? self.admission.mayRun($0.0) : self.admission.mayDisclose($0.0, $0.1) } && current() && cycle == expectedCycle && pending == expected
            }
            guard permitted() else { retire(); return }
            let continuation = UUID().uuidString; issuedContinuation = admission.serialV3 == nil ? nil : continuation
            attribution?.beginContinuationIfPresent(delegationID: pending.first?.delegationID, continuationID: issuedContinuation)
            if notRun || results.count != 1 {
                if notRun {
                    interruptions.round.answers = admission.queueAnswers(results, continuation: continuation, current: permitted, send: sendBatch)
                }
                let queued = notRun ? interruptions.round.answers != nil :
                    admission.queueProofBatch(results, expected: expected, continuation: issuedContinuation, current: permitted, send: sendBatch)
                return queued ? () : retire()
            }
            let frames = Self.resultFrames(results, continuation)
            let ticket = admission.dispatchTicket?(results[0].0, results[0].1)
            if admission.dispatchTicket != nil, ticket == nil {
                retire(); return
            }
            interruptions.round.ticket = ticket
            send(frames, permitted, ticket)
            return
        }
        let request = pending[results.count]
        guard admission.mayRun(request) else { retire(); return }
        timing?.finish()
        interruptions.round.launched = true
        let expectedCycle = cycle
        cancel = admission.execute(request) { [weak self] result in
            DispatchQueue.main.async { [weak self] in
                guard let self, !retired, cycle == expectedCycle else { return }
                let currentIndex = results.count
                guard progress == currentIndex else { return }
                progress += 1
                cancel = nil
                guard let result, !result.isEmpty, result.utf8.count <= LiveCommonToolCatalog.resultLimit else { retire(); return }
                if result == LiveCommonToolCatalog.argumentsNotRun, !mayCorrectArguments() {
                    return
                }
                runBatch(results + [(request, result)], current: current, send: send)
            }
        }
    }
}
