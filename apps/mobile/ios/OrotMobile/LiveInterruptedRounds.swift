import Foundation

/// Speech, the next question and mute can reach a tool request before it is finished. They settle
/// that one request and keep the call:
///
/// - Nothing reached the app yet: each call is answered as not run, and never runs later.
/// - The app is working, or its result has not left: the request is cancelled, its result stays on
///   the phone and one short answer says what happened.
/// - A first frame has left: it cannot be taken back, so the rest goes out exactly once and the
///   next question waits for that receipt.
struct LiveInterruptedRounds {
    typealias Request = LiveResponsesAdmission.Request

    /// The progress of the current response only.
    struct Round {
        /// Someone spoke before the app was asked, so these calls may no longer run.
        var withdrawn = false
        var launched = false
        /// Queued not-run answers and their continuation; they hold no record.
        var answers: LiveNativeResultBatch?
        /// Frames of this round that wait until an interrupted save is answered.
        var afterSaves: (() -> Void)?
        var ticket: LiveNativeResultDispatchAuthority.Ticket?
    }

    static let heldLimit = 512, owedLimit = LiveFaultAnswer.maximumIDs
    /// The same limit as an exact result's own ticket.
    static let receiptDeadline = DispatchTimeInterval.seconds(10)

    var round = Round()
    var retiredBySpeech: LiveNativeToolRegistry.ReceiptScope?
    /// Questions that no longer run tools, including those opened while muted.
    var setAside = Set<String>()
    /// Completed faults and failed terminals neither run late calls nor answer them.
    var quietlyEnded = Set<String>()
    var owed: [Owed] = []
    /// Owed answers in the socket queue, which a mute takes back while they are unsent.
    var queued: [(owed: Owed, batch: LiveNativeResultBatch)] = []
    var held: [(event: [String: Any], replay: () -> Void)] = []
    var hold: UUID?
    /// Mute arrived after a first frame had left; its receipt ends the round.
    var endsAtReceipt = false
    /// The question that already went on once after speech.
    var continued: String?

    mutating func takeHeld() -> [(event: [String: Any], replay: () -> Void)] {
        defer { held = []; hold = nil }
        return held
    }
}

extension LiveResponsesToolBridge {
    /// A proof batch keeps its own stricter rules, and the legacy port has no serial receipt.
    var settlesInterruptions: Bool {
        indexed == nil && admission.serialV3 != nil
    }

    private var isFinished: Bool {
        admission.serialV3?.allowsFreshSpeech(emptyTerminal) == true
    }

    private var isWriting: Bool {
        settlesInterruptions && delegation != nil && !isFinished &&
            (interruptions.round.answers != nil || interruptions.round.ticket?.hasHandedFrame == true)
    }

    /// Only the frames that follow an already handed one may go out while muted.
    var finishesMutedWrite: Bool {
        isSuspendedForMute && interruptions.endsAtReceipt
    }

    // MARK: Speech

    /// New speech revokes work that can still be revoked. It never authorizes any.
    func interruptBySpeech(current: @escaping () -> Bool, send: @escaping Send) {
        if abandonDeclaredResultWait() {
            return
        }
        guard !isWriting else { return }
        guard settlesInterruptions, !interruptions.round.launched else {
            guard let delegation, cancelLaunched() else { retire(); return }
            interruptions.retiredBySpeech = (delegation.id, delegation.response)
            let cancelled = pending
            closeRound()
            owe(cancelled, launched: true)
            return
        }
        interruptions.round.withdrawn = true
        if spent {
            // The response is complete but the app was not asked yet.
            approvalSettled = true; cancel = nil
            answerNotRun(current: current, send: send)
        }
    }

    /// Answer every call of a response that may not run, then let the model go on. After speech it
    /// may do so once: an "mm-hm" must not lose the question, and repeated speech must not loop.
    func answerNotRun(current: @escaping () -> Bool, send: @escaping Send) {
        if pending.count > 1 {
            answerFault(.multipleCalls, current: current); return
        }
        if interruptions.round.withdrawn {
            guard interruptions.continued != delegation?.id else { setRoundAside(); return }
            interruptions.continued = delegation?.id
        }
        let answer = LiveInterruptedOutcome.notRun.answer
        runBatch(pending.map { ($0, answer) }, current: current, send: send)
    }

    // MARK: The next question

    /// Keep later events in order until the frames before them are confirmed. Without that receipt
    /// nobody knows what the service got, so the tools end instead of guessing or sending again.
    func waitsForReceipt(_ envelope: [String: Any], replay: @escaping () -> Void) -> Bool {
        if interruptions.held.isEmpty {
            guard isWriting, let next = nextQuestion(envelope), next != delegation?.id else { return false }
            let hold = UUID()
            interruptions.hold = hold
            DispatchQueue.main.asyncAfter(deadline: .now() + LiveInterruptedRounds.receiptDeadline) { [weak self] in
                if self?.interruptions.hold == hold {
                    self?.retire()
                }
            }
        }
        guard interruptions.held.count < LiveInterruptedRounds.heldLimit else { retire(); return true }
        interruptions.held.append((envelope, replay))
        return true
    }

    /// A new question ends an unfinished one, also when no transcript arrived before it.
    /// If its request cannot be cancelled, the serial ledger refuses the new question.
    func makeWay(for id: String) {
        guard settlesInterruptions, let delegation, delegation.id != id, admission.serialV3?.stale(id) != true, !isFinished else { return }
        guard cancelIfLaunched() else { return }
        setRoundAside()
    }

    /// The only receipt that opens the next round: the continuation left after every answer.
    func receiptConfirmed() {
        if interruptions.endsAtReceipt {
            interruptions.endsAtReceipt = false
            setRoundAside()
        }
        guard !interruptions.held.isEmpty else { return }
        // The socket is still settling this write; replay after it returns.
        DispatchQueue.main.async { [weak self] in
            self?.interruptions.takeHeld().forEach { $0.replay() }
        }
    }

    // MARK: Mute

    /// Keep the admitted session. Mute discards tools: what has not left is cancelled, and what
    /// arrives while muted is answered as not run after the mute, before the next question.
    func suspendForMute() -> Bool {
        guard !isSuspendedForMute else { return true }
        guard !retired, admission.serialV3 != nil, admission.backendAllowed() else { return false }
        _ = abandonDeclaredResultWait()
        abandonHeldDeclaredResults()
        restoreDeclaredToolsIfNeeded()
        withdrawUnsentAnswers()
        if isWriting {
            interruptions.endsAtReceipt = true
        } else if delegation != nil {
            // Cancel while the request is still owned; its answer then waits for the end of the mute.
            guard cancelIfLaunched() else { return false }
            isSuspendedForMute = true
            setRoundAside()
        }
        isSuspendedForMute = true
        if let owner {
            interruptions.takeHeld().forEach { observeWhileMuted($0.event, owner: owner) }
        }
        return true
    }

    /// Remember only identities, so a question opened while muted cannot run a tool later.
    func observeWhileMuted(_ envelope: [String: Any], owner current: Owner) {
        guard settlesInterruptions, !retired, owner == nil || owner == current else { return }
        owner = current
        if let id = nextQuestion(envelope) {
            guard interruptions.setAside.count < 4096 else { retire(); return }
            if id != delegation?.id {
                interruptions.setAside.insert(id)
            }
        } else if let id = envelope["delegation_id"] as? String, !declaredResults.abandoned.contains(id) {
            answerLateCall(envelope)
        }
    }

    func resumeAfterMute() {
        isSuspendedForMute = false
        sendOwedAnswers()
    }

    // MARK: Leaving a round

    /// Whether this event belongs to a question that may not run tools any more.
    func isSetAside(_ delegationID: String) -> Bool {
        interruptions.setAside.contains(delegationID) || admission.serialV3?.stale(delegationID) == true
    }

    /// Interrupted calls can owe outputs; a quietly ended faulty question never does.
    func answerLateCall(_ envelope: [String: Any]) {
        guard settlesInterruptions, let owner, envelope["type"] as? String == "response.event",
              let delegationID = envelope["delegation_id"] as? String, RealtimeVoiceToolLease.validID(delegationID),
              !interruptions.quietlyEnded.contains(delegationID),
              let event = envelope["event"] as? [String: Any], event["type"] as? String == "response.output_item.done",
              let item = event["item"] as? [String: Any], item["type"] as? String == "function_call",
              let functionID = item["call_id"] as? String, RealtimeVoiceToolLease.validID(functionID),
              admission.serialV3?.rememberFunction(functionID) == true else { return }
        // The answer goes out by call ID alone; the item does not always name its response.
        owe([.init(owner: owner, delegationID: delegationID, responseID: delegationID, functionID: functionID, name: "")])
    }

    private func nextQuestion(_ envelope: [String: Any]) -> String? {
        guard envelope["type"] as? String == "session.delegation.created",
              let id = Self.openedDelegation(envelope)?.id, !isSetAside(id) else { return nil }
        return id
    }

    /// Cancel what the app was asked to do, while nothing of it has left.
    func cancelLaunched() -> Bool {
        pending.first.map { admission.supersedeUnsentRound?($0) == true } == true
    }

    private func cancelIfLaunched() -> Bool {
        guard !isFinished, interruptions.round.launched || !settlesInterruptions else { return true }
        return cancelLaunched()
    }

    private func setRoundAside() {
        guard let delegation else { return }
        let unanswered = isFinished ? [] : pending, launched = interruptions.round.launched
        interruptions.setAside.insert(delegation.id)
        closeRound()
        owe(unanswered, launched: launched)
    }

    func closeRound() {
        delegation = nil; incomingContinuation = nil; cancel = nil
        attribution?.retire()
        resetRound()
        emptyTerminal = true
    }
}
