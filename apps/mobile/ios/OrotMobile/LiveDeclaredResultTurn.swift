import CryptoKit
import Foundation

/// One spoken delegation, not one backend response. Only actual declared outcomes
/// count, and identical typed input is compared in canonical JSON order.
struct LiveDeclaredResultTurn {
    static let limit = 16
    var delegation: String?
    private var count = 0
    private var inputs = Set<Data>()
    var exhausted: String?
    var finalResponse: String?
    var abandoned = Set<String>()
    var autoReady = true
    var setting: (id: String, choice: String, deadline: DispatchTime, ticket: LiveNativeResultDispatchAuthority.Ticket?, accepted: () -> Void)?
    var issued = Set<String>()
    var held: [() -> Void] = []
    var heldDelegations = Set<String>()

    mutating func open(_ id: String) {
        if let exhausted {
            abandoned.insert(exhausted)
        }
        delegation = id; count = 0; inputs = []; exhausted = nil; finalResponse = nil
    }

    /// Closed projected outcomes only; ordinary empty reads and declined saves do not count.
    func isDeclared(_ request: LiveResponsesAdmission.Request, _ raw: String) -> Bool {
        guard let object = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: String],
              object.count == 2, object["tool"] == request.name else { return false }
        return object["status"] == "outside_consent" || object["status"] == "nothing_to_save"
    }

    mutating func record(_ request: LiveResponsesAdmission.Request, _ raw: String, catalog: LiveCommonToolCatalog) -> (wire: String, finish: Bool)? {
        guard delegation == request.delegationID, exhausted == nil, isDeclared(request, raw),
              let arguments = request.canonicalArguments,
              let object = try? JSONSerialization.jsonObject(with: Data(arguments.utf8)),
              let input = try? JSONSerialization.data(withJSONObject: [request.name, object], options: [.sortedKeys]),
              var result = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any]
        else { return nil }
        if count == 0 {
            result["usableTools"] = catalog.names.filter { catalog != .v3 || !LiveCommonToolCatalog.isRecordRead($0) }
        }
        count += 1
        let repeated = !inputs.insert(input).inserted
        // Same measured bound as the common text declaredResultTurn.
        let finish = repeated || count >= Self.limit
        if finish {
            exhausted = request.delegationID
        }
        guard let data = try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]) else { return nil }
        return (count == 1 ? String(decoding: data, as: UTF8.self) : raw, finish)
    }

    func isFinal(_ delegation: String, _ response: String) -> Bool {
        exhausted == delegation && finalResponse == response
    }
}

extension LiveResponsesToolBridge {
    /// Build the existing exact result ticket and continuation. The JS-owned raw
    /// output remains the subject of every disclosure/current check; only the
    /// native declared result can add the public catalog names to its wire bytes.
    func sendCompletedBatch(_ results: [(Request, String)], expected: [Request], notRun: Bool,
                            permitted: @escaping () -> Bool, send: @escaping Send)
    {
        let continuation = UUID().uuidString
        issuedContinuation = admission.serialV3 == nil ? nil : continuation
        let submit = { [weak self] (wire: [(Request, String)], ticket: LiveNativeResultDispatchAuthority.Ticket?) in
            guard let self, permitted() else { self?.retire(); return }
            attribution?.beginContinuationIfPresent(delegationID: pending.first?.delegationID, continuationID: issuedContinuation)
            interruptions.round.ticket = ticket
            send(Self.resultFrames(wire, continuation), permitted, ticket)
        }
        if notRun || results.count != 1 {
            attribution?.beginContinuationIfPresent(delegationID: pending.first?.delegationID, continuationID: issuedContinuation)
            if notRun {
                interruptions.round.answers = admission.queueAnswers(results, continuation: continuation, current: permitted, send: sendBatch)
            }
            let queued = notRun ? interruptions.round.answers != nil :
                admission.queueProofBatch(results, expected: expected, continuation: issuedContinuation, current: permitted, send: sendBatch)
            return queued ? () : retire()
        }
        let (request, raw) = results[0]
        let ticket = admission.dispatchTicket?(request, raw)
        if admission.dispatchTicket != nil, ticket == nil {
            retire(); return
        }
        guard let catalog = admission.commonCatalog, let ticket, declaredResults.isDeclared(request, raw) else {
            submit(results, ticket); return
        }
        guard let projection = declaredResults.record(request, raw, catalog: catalog), ticket.resultKind.allows(raw) else { retire(); return }
        if projection.wire != raw {
            guard ticket.bindDeclaredProjection(Data(SHA256.hash(data: Data(projection.wire.utf8)))) else { retire(); return }
        }
        let wire = [(request, projection.wire)]
        if projection.finish {
            declaredResults.autoReady = false
            updateDeclaredTools("none", ticket: ticket) { submit(wire, ticket) }
        } else {
            submit(wire, ticket)
        }
    }

    /// One command is outstanding. Do not let an unrelated provider error settle
    /// it, and do not send a protected result before its correlated receipt.
    private func updateDeclaredTools(_ choice: String, ticket: LiveNativeResultDispatchAuthority.Ticket? = nil, accepted: @escaping () -> Void = {}) {
        guard !retired, let owner else { return }
        let id = UUID().uuidString
        declaredResults.issued.insert(id)
        let deadline = DispatchTime.now() + LiveInterruptedRounds.receiptDeadline
        declaredResults.setting = (id, choice, deadline, ticket, accepted)
        let frame: [String: Any] = ["type": "session.update", "event_id": id,
                                    "session": ["delegation": ["type": "responses", "responses": ["tool_choice": choice]]]]
        guard sendControl(frame) else { declaredSettingFailed(id); return }
        DispatchQueue.main.asyncAfter(deadline: deadline) { [weak self] in
            guard let self, self.owner == owner else { return }
            declaredSettingFailed(id)
        }
    }

    func settleDeclaredToolSetting(_ event: [String: Any]) -> Bool {
        guard !retired, let owner, let type = event["type"] as? String else { return false }
        if type == "error", let details = event["error"] as? [String: Any],
           let id = details["client_event_id"] as? String, declaredResults.issued.contains(id),
           event["client_event_id"] == nil || event["client_event_id"] as? String == id
        {
            declaredSettingFailed(id)
            return true
        }
        guard type == "session.updated", let id = event["client_event_id"] as? String,
              declaredResults.issued.contains(id) else { return false }
        guard let pending = declaredResults.setting, pending.id == id,
              let session = event["session"] as? [String: Any], session["id"] as? String == owner.sessionID,
              let delegation = session["delegation"] as? [String: Any], delegation["type"] as? String == "responses",
              let responses = delegation["responses"] as? [String: Any], responses["tool_choice"] as? String == pending.choice
        else { return true }
        guard DispatchTime.now() < pending.deadline, pending.ticket?.canStartDeclaredResult() != false else {
            declaredSettingFailed(id); return true
        }
        declaredResults.setting = nil
        if pending.choice == "auto" {
            declaredResults.autoReady = true
            let held = declaredResults.held
            declaredResults.held = []; declaredResults.heldDelegations = []
            held.forEach { $0() }
        }
        pending.accepted()
        return true
    }

    private func declaredSettingFailed(_ id: String) {
        guard let pending = declaredResults.setting, pending.id == id else { return }
        if pending.choice == "none" {
            _ = abandonDeclaredResultWait()
        } else {
            declaredResults.setting = nil
            abandonHeldDeclaredResults()
        }
    }

    /// Mute or a failed restore cancels only the actual delegations that arrived
    /// while tools were unavailable. A late ack or duplicate cannot replay them.
    func abandonHeldDeclaredResults() {
        declaredResults.abandoned.formUnion(declaredResults.heldDelegations)
        declaredResults.held = []; declaredResults.heldDelegations = []
    }

    /// No result frame has left while waiting for none. Abandon only this owned
    /// request, with no owed result or continuation for its exhausted delegation.
    @discardableResult
    func abandonDeclaredResultWait() -> Bool {
        guard declaredResults.setting?.choice == "none", let delegation else { return false }
        declaredResults.setting = nil
        guard cancelLaunched() else { retire(); return true }
        declaredResults.abandoned.insert(delegation.id)
        closeRound()
        restoreDeclaredToolsIfNeeded()
        return true
    }

    func restoreDeclaredToolsIfNeeded() {
        guard !declaredResults.autoReady, declaredResults.setting?.choice != "auto" else { return }
        updateDeclaredTools("auto")
    }

    func declaredFinalResponseCreated(_ id: String, _ response: String) {
        guard declaredResults.exhausted == id else { return }
        declaredResults.finalResponse = response
        restoreDeclaredToolsIfNeeded()
    }

    /// A new delegation must not obtain a tool while the prior setting has not
    /// been restored. Hold the real events in order under the existing receipt
    /// queue bound, never fabricate a response or admit it without the ack.
    func holdsDeclaredResultEvent(_ event: [String: Any], replay: @escaping () -> Void) -> Bool {
        guard !declaredResults.autoReady else { return false }
        if event["type"] as? String == "session.delegation.created", let next = Self.openedDelegation(event),
           next.id != declaredResults.exhausted
        {
            _ = abandonDeclaredResultWait()
            restoreDeclaredToolsIfNeeded()
            if declaredResults.autoReady {
                return false
            }
            guard declaredResults.setting?.choice == "auto" else {
                declaredResults.abandoned.insert(next.id); return true
            }
            declaredResults.heldDelegations.insert(next.id)
        } else if declaredResults.held.isEmpty {
            return false
        }
        guard declaredResults.held.count < LiveInterruptedRounds.heldLimit else { retire(); return true }
        declaredResults.held.append(replay)
        return true
    }
}
