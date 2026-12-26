import Foundation

extension LiveInterruptedRounds {
    /// One output still to send; without an outcome the app has yet to say what happened.
    struct Owed {
        let request: Request
        var outcome: LiveInterruptedOutcome?
        /// Another fixed answer than the one of an interruption.
        var answer: String?

        /// Unknown after the deadline is only the app's fallback, so a later report still decides.
        func awaitsReport(of request: Request) -> Bool {
            self.request == request && (outcome == nil || outcome == .unknown)
        }
    }
}

extension LiveResponsesToolBridge {
    /// Local storage settles quickly. Half of a result's own deadline still lets the next result,
    /// which waits for this answer, leave in time.
    private static let reportDeadline = DispatchTimeInterval.seconds(5)

    /// A call that reached the app and was a save may be stored; nothing else has an effect.
    func owe(_ requests: [Request], launched: Bool = false, answer: String? = nil) {
        guard settlesInterruptions else { return }
        interruptions.owed += requests.map { request in
            .init(request: request, outcome: launched && LiveCommonToolCatalog.isSave(request.name) ? nil : .notRun, answer: answer)
        }
        guard interruptions.owed.count <= LiveInterruptedRounds.owedLimit else { retire(); return }
        for owed in interruptions.owed.suffix(requests.count) where owed.outcome == nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.reportDeadline) { [weak self] in
                self?.settleOwed(owed.request, .unknown)
            }
        }
        sendOwedAnswers()
    }

    /// The model may correct arguments once in a question, like the one continuation after speech.
    /// A repeated mistake is answered without a continuation, and the question ends.
    func mayCorrectArguments() -> Bool {
        guard let delegation, interruptions.continued == delegation.id else {
            interruptions.continued = delegation?.id
            return true
        }
        guard cancelLaunched() else { retire(); return false }
        let repeated = pending
        interruptions.setAside.insert(delegation.id)
        closeRound()
        owe(repeated, answer: LiveCommonToolCatalog.argumentsNotRun)
        return false
    }

    /// What the app can tell is judged when the answer leaves. One that left is never corrected; one
    /// in the socket queue keeps its frame, and uses the report only when a mute takes it back.
    func settleOwed(_ request: Request, _ outcome: LiveInterruptedOutcome) {
        if let index = interruptions.queued.firstIndex(where: { $0.owed.awaitsReport(of: request) }) {
            interruptions.queued[index].owed.outcome = outcome
        }
        guard let index = interruptions.owed.firstIndex(where: { $0.awaitsReport(of: request) }) else { return }
        interruptions.owed[index].outcome = outcome
        sendOwedAnswers()
        guard !awaitsSave else { return }
        let waiting = interruptions.round.afterSaves
        interruptions.round.afterSaves = nil
        waiting?()
    }

    private var awaitsSave: Bool {
        interruptions.owed.contains { $0.outcome == nil }
    }

    /// The service refuses `response.create` while an earlier call has no output, so the frames of
    /// this round wait for that answer. Leaving the round drops them.
    func waitsForSaves(_ send: @escaping () -> Void) -> Bool {
        guard awaitsSave else { return false }
        interruptions.round.afterSaves = send
        return true
    }

    /// Answers alone start no response. They may queue beside a result, which keeps its own checks.
    func sendOwedAnswers() {
        guard !isSuspendedForMute, !retired else { return }
        interruptions.queued.removeAll { queued in !MainActor.assumeIsolated { queued.batch.isUnsent } }
        // One batch each, so an answer has either left or can still be taken back.
        while let index = interruptions.owed.firstIndex(where: { $0.outcome != nil }) {
            let owed = interruptions.owed.remove(at: index)
            let current = { [weak self] in
                guard let self else { return false }
                return !retired && admission.backendAllowed()
            }
            guard let outcome = owed.outcome,
                  let batch = admission.queueAnswers([(owed.request, owed.answer ?? outcome.answer)], continuation: nil, current: current, send: sendBatch)
            else { retire(); return }
            interruptions.queued.append((owed, batch))
        }
    }

    /// An answer waits for the end of the mute unless a part of it was already handed over, also
    /// when earlier audio still holds it in the queue. It then says what the app knows by that time.
    func withdrawUnsentAnswers() {
        let unsent = interruptions.queued.filter { queued in MainActor.assumeIsolated { queued.batch.withdraw() } }
        interruptions.queued = []
        interruptions.owed = unsent.map(\.owed) + interruptions.owed
        if let answers = interruptions.round.answers, MainActor.assumeIsolated({ answers.withdraw() }) {
            interruptions.round.answers = nil
        }
    }
}
