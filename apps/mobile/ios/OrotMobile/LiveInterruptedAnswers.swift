import Foundation

extension LiveInterruptedRounds {
    /// One output still to send; without an outcome the app has yet to say what happened.
    struct Owed {
        let request: Request
        var outcome: LiveInterruptedOutcome?
    }
}

extension LiveResponsesToolBridge {
    /// Local storage settles quickly. Half of a result's own deadline still lets the next result,
    /// which waits for this answer, leave in time.
    private static let reportDeadline = DispatchTimeInterval.seconds(5)

    /// A call that reached the app and was a save may be stored; nothing else has an effect.
    func owe(_ requests: [Request], launched: Bool = false) {
        guard settlesInterruptions else { return }
        interruptions.owed += requests.map { request in
            .init(request: request, outcome: launched && LiveCommonToolCatalog.isSave(request.name) ? nil : .notRun)
        }
        guard interruptions.owed.count <= LiveInterruptedRounds.owedLimit else { retire(); return }
        for owed in interruptions.owed.suffix(requests.count) where owed.outcome == nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.reportDeadline) { [weak self] in
                self?.settleOwed(owed.request, .unknown)
            }
        }
        sendOwedAnswers()
    }

    /// An answer that already left is never corrected, so a second report changes nothing.
    func settleOwed(_ request: Request, _ outcome: LiveInterruptedOutcome) {
        guard let index = interruptions.owed.firstIndex(where: { $0.request == request && $0.outcome == nil }) else { return }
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
        while true {
            let next = interruptions.owed.compactMap { owed in owed.outcome.map { (owed.request, $0.answer) } }.prefix(8)
            guard !next.isEmpty else { return }
            interruptions.owed.removeAll { owed in next.contains { $0.0 == owed.request } }
            let current = { [weak self] in
                guard let self else { return false }
                return !retired && admission.backendAllowed()
            }
            guard admission.queueAnswers(Array(next), continuation: nil, current: current, send: sendBatch) else { retire(); return }
        }
    }
}
