import Foundation

/// Settle an unambiguous owned Live response under the app admission. Legacy Realtime cannot use this port.
final class LiveResponsesToolBridge {
    typealias Owner = LiveResponsesAdmission.Owner
    typealias Request = LiveResponsesAdmission.Request
    typealias Send = ([[String: Any]], @escaping () -> Bool, LiveNativeResultDispatchAuthority.Ticket?) -> Void

    private let admission: LiveResponsesAdmission
    private let registry: LiveNativeToolRegistry
    private let discard: () -> Void; private let attribution: LiveContinuationAudioAttribution?
    private let sendBatch: (@MainActor (LiveNativeResultBatch) -> Bool)?
    private var owner: Owner?
    private var delegation: (id: String, response: String, offset: Int, timestamp: DispatchTime?)?
    private var pending: [Request] = [], indexed: LiveCompletedFunctionSet?
    private var received: [String: ManagedToolEventReceipt] = [:]
    private var skippedResponses = Set<String>()
    private var interruptedRounds = LiveNativeToolRegistry.InterruptedRounds()
    var isSuspendedForMute = false
    /// Several calls in one response, without a proof source: none runs and each is answered as not run.
    private var setsAside: Bool {
        pending.count > 1 && indexed == nil && admission.serialV3 != nil
    }

    private var created = false, spent = false
    private var progress = 0
    private var cycle: UUID?
    private var issuedContinuation: String?, incomingContinuation: String?
    private var emptyTerminal = false, approvalSettled = false, retired = false
    private var cancel: (() -> Void)?
    init(admission: LiveResponsesAdmission, registry: LiveNativeToolRegistry,
         attribution: LiveContinuationAudioAttribution? = nil,
         sendBatch: (@MainActor (LiveNativeResultBatch) -> Bool)? = nil, discard: @escaping () -> Void)
    {
        self.admission = admission; self.registry = registry; self.attribution = attribution; self.sendBatch = sendBatch; self.discard = discard
        indexed = admission.serialV3 != nil && admission.canQueueProofBatch && sendBatch != nil ? .init() : nil
    }

    func ownsCompleted(_ request: Request) -> Bool {
        !retired && !isSuspendedForMute && spent && owner == request.owner && delegation?.id == request.delegationID &&
            delegation?.response == request.responseID && pending.contains(request)
    }

    func retire() {
        guard !retired else { return }
        retired = true
        admission.retireDispatch?()
        received.removeAll(); indexed = nil
        let stop = cancel
        cancel = nil
        stop?(); discard(); attribution?.retire()
    }

    /// Keep the admitted V3 session only for a clean round or an exactly unsent challenge.
    func suspendForMute() -> Bool {
        guard !isSuspendedForMute else { return true }
        guard !retired, let serial = admission.serialV3, admission.backendAllowed() else { return false }
        if let delegation {
            guard serial.allowsFreshSpeech(emptyTerminal) ||
                pending.first.map({ admission.supersedeUnsentRound?($0) == true }) == true else { return false }
            interruptedRounds.mutedDelegationID = delegation.id
            self.delegation = nil; incomingContinuation = nil; cancel = nil; attribution?.retire()
            resetRound()
            emptyTerminal = true
        }
        isSuspendedForMute = true
        return true
    }

    func receive(_ envelope: [String: Any], owner: Owner, current: @escaping () -> Bool, send: @escaping Send) {
        guard !isSuspendedForMute else { return }
        guard !retired, current(), admission.backendAllowed() else { retire(); return }
        guard self.owner == nil || self.owner == owner else { retire(); return }
        self.owner = owner
        if envelope["type"] as? String == "response.event", let old = envelope["delegation_id"] as? String,
           old == interruptedRounds.mutedDelegationID || admission.serialV3?.stale(old) == true
        {
            return
        }
        if delegation == nil, envelope["type"] as? String == "session.input_transcript.delta" {
            return
        }
        guard let id = envelope["event_id"] as? String, RealtimeVoiceToolLease.validID(id) else { return }
        let observed = indexed?.receipt(envelope) ?? registry.receipt(for: envelope, owner: owner, delegation: delegation.map { ($0.id, $0.response) }, retiredSpeech: interruptedRounds.retiredBySpeech, prior: received[id])
        if let prior = received[id] {
            guard prior.matches(observed) else { retire(); return }
            return
        }
        if admission.serialV3 != nil, received.count >= 4096 {
            retire(); return
        }
        received[id] = observed
        if envelope["type"] as? String == "session.delegation.created" {
            guard let (delegationID, responseID, offset) = Self.openedDelegation(envelope), !skippedResponses.contains(responseID) else { return }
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
        // Calls set aside run nothing and send no record, so speech has nothing to revoke.
        if !setsAside, envelope["type"] as? String == "session.input_transcript.delta",
           let start = envelope["start_ms"] as? Int, start > delegation.offset,
           admission.serialV3?.allowsFreshSpeech(emptyTerminal) != true
        {
            if let request = pending.first, admission.supersedeUnsentRound?(request) == true {
                interruptedRounds.retiredBySpeech = (delegation.id, delegation.response)
                self.delegation = nil; incomingContinuation = nil; cancel = nil; resetRound(); emptyTerminal = true; attribution?.retire()
            } else {
                retire()
            }
            return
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
        if setsAside {
            return runBatch(pending.map { ($0, LiveResponsesAdmission.notRun) }, current: current, send: send)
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

    private func resetRound() {
        pending.removeAll(); indexed = indexed.map { _ in LiveCompletedFunctionSet() }
        issuedContinuation = nil; cycle = UUID()
        created = false; spent = false; approvalSettled = false; emptyTerminal = false; progress = 0
    }

    private func runBatch(_ results: [(Request, String)], current: @escaping () -> Bool, send: @escaping Send,
                          timing: LiveManagedToolLatency.ApprovalTiming? = nil)
    {
        guard !retired, current(), admission.backendAllowed() else { retire(); return }
        if results.count == pending.count {
            let expected = pending, expectedCycle = cycle, notRun = setsAside
            let permitted = { [weak self] in
                guard let self, !retired, current(), admission.backendAllowed() else { return false }
                return results.allSatisfy { notRun ? self.admission.mayRun($0.0) : self.admission.mayDisclose($0.0, $0.1) } && current() && cycle == expectedCycle && pending == expected
            }
            guard permitted() else { retire(); return }
            let continuation = UUID().uuidString; issuedContinuation = admission.serialV3 == nil ? nil : continuation
            attribution?.beginContinuationIfPresent(delegationID: pending.first?.delegationID, continuationID: issuedContinuation)
            if results.count != 1 {
                let queued = notRun ? admission.queueNotRun(expected, continuation: continuation, current: permitted, send: sendBatch) :
                    admission.queueProofBatch(results, expected: expected, continuation: issuedContinuation, current: permitted, send: sendBatch)
                return queued ? () : retire()
            }
            let frames = Self.resultFrames(results, continuation)
            let ticket = admission.dispatchTicket?(results[0].0, results[0].1)
            if admission.dispatchTicket != nil, ticket == nil {
                retire(); return
            }
            send(frames, permitted, ticket)
            return
        }
        let request = pending[results.count]
        guard admission.mayRun(request) else { retire(); return }
        timing?.finish()
        let expectedCycle = cycle
        cancel = admission.execute(request) { [weak self] result in
            DispatchQueue.main.async { [weak self] in
                guard let self, !retired, cycle == expectedCycle else { return }
                let currentIndex = results.count
                guard progress == currentIndex else { return }
                progress += 1
                cancel = nil
                guard let result, !result.isEmpty, result.utf8.count <= 8192 else { retire(); return }
                runBatch(results + [(request, result)], current: current, send: send)
            }
        }
    }
}
