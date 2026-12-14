import Foundation

/// Correlates an admitted Live tool continuation to its matching server response
/// and first rendered PCM output only through explicit wire identities.
/// Never pairs unattributed audio deltas by arrival order or logs IDs/payloads.
final class LiveContinuationAudioAttribution: @unchecked Sendable {
    enum Stage: String, Equatable, Sendable {
        case continuationToResponseCreated = "continuation_to_response_created"
        case continuationToFirstAudioDelta = "continuation_to_first_audio_delta"
        case continuationToFirstRenderedAudio = "continuation_to_first_rendered_audio"
    }

    private struct Pending {
        let delegationID: String
        let continuationID: String
        let startedAt: DispatchTime?
        var responseID: String?
        var audioDeltaObserved = false
        var renderEpoch: UUID?
    }

    private static let diagnosticsEnabled = ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS")
    private let lock = NSLock()
    private var pending: Pending?
    var clock: () -> DispatchTime? = { diagnosticsEnabled ? .now() : nil }
    var observe: ((Stage, UInt64) -> Void)?

    /// Arm a fresh continuation window and retire any earlier uncompleted turn
    /// so late events from a superseded response cannot cross into this turn.
    func beginContinuation(delegationID: String, continuationID: String, at now: DispatchTime? = nil) {
        guard !delegationID.isEmpty, !continuationID.isEmpty else {
            retire()
            return
        }
        lock.lock()
        let start = now ?? (observe != nil ? .now() : clock())
        pending = Pending(delegationID: delegationID, continuationID: continuationID, startedAt: start)
        lock.unlock()
    }

    func beginContinuationIfPresent(delegationID: String?, continuationID: String?) {
        guard let delegationID, let continuationID else { return }
        beginContinuation(delegationID: delegationID, continuationID: continuationID)
    }

    /// Record the server's continuation `response.created` only when both the
    /// delegation and echoed `client_event_id` match the active continuation.
    @discardableResult
    func observeResponseCreated(
        delegationID: String,
        continuationID: String,
        responseID: String,
        at now: DispatchTime? = nil,
    ) -> Bool {
        guard !responseID.isEmpty else { return false }
        lock.lock()
        guard var current = pending, current.responseID == nil,
              current.delegationID == delegationID, current.continuationID == continuationID
        else {
            lock.unlock()
            return false
        }
        current.responseID = responseID
        pending = current
        let start = current.startedAt
        let observer = observe
        lock.unlock()
        emit(.continuationToResponseCreated, since: start, at: now, observe: observer)
        return true
    }

    /// Attribute the first nonempty PCM delta only when the wire event explicitly
    /// carries the correlated `response_id` (and matching `delegation_id` if present).
    @discardableResult
    func observeAudioDelta(_ event: [String: Any], captureEpoch: UUID, at now: DispatchTime? = nil) -> Bool {
        guard let responseID = event["response_id"] as? String, !responseID.isEmpty else { return false }
        let eventDelegation = event["delegation_id"]
        lock.lock()
        guard var current = pending, !current.audioDeltaObserved, current.responseID == responseID else {
            lock.unlock()
            return false
        }
        if let eventDelegation {
            guard let delegationID = eventDelegation as? String, delegationID == current.delegationID else {
                lock.unlock()
                return false
            }
        }
        current.audioDeltaObserved = true
        current.renderEpoch = captureEpoch
        pending = current
        let start = current.startedAt
        let observer = observe
        lock.unlock()
        emit(.continuationToFirstAudioDelta, since: start, at: now, observe: observer)
        return true
    }

    /// Emit the correlated first playable audio duration once for the exact
    /// capture epoch that enqueued the matched continuation's first PCM delta.
    @discardableResult
    func observeRenderedOutput(captureEpoch: UUID, at now: DispatchTime? = nil) -> Bool {
        lock.lock()
        guard let current = pending, current.renderEpoch == captureEpoch else {
            lock.unlock()
            return false
        }
        pending = nil
        let start = current.startedAt
        let observer = observe
        lock.unlock()
        emit(.continuationToFirstRenderedAudio, since: start, at: now, observe: observer)
        return true
    }

    func retire() {
        lock.lock()
        pending = nil
        lock.unlock()
    }

    private func emit(
        _ stage: Stage,
        since start: DispatchTime?,
        at end: DispatchTime?,
        observe: ((Stage, UInt64) -> Void)?,
    ) {
        guard let start else { return }
        let finish = (end ?? .now()).uptimeNanoseconds
        guard finish >= start.uptimeNanoseconds else { return }
        let elapsed = (finish - start.uptimeNanoseconds) / 1_000_000
        guard elapsed <= 300_000 else { return }
        observe?(stage, elapsed)
        if Self.diagnosticsEnabled {
            NSLog("OROT_PROVIDER_DIAGNOSTIC layer=app feature=live_health stage=%@ elapsed_ms=%d", stage.rawValue, Int(elapsed))
        }
    }
}
