import CryptoKit
import Foundation

/// An exact approved tool batch, retained only by its current socket queue.
final class LiveQueuedToolPermit {
    private let current: () -> Bool
    private let batch: LiveNativeResultBatch?
    let ticket: LiveNativeResultDispatchAuthority.Ticket?
    private var retired = false
    var continuationDelegation: String? {
        ticket?.continuationDelegation ?? batch?.continuationDelegation
    }

    var tracksOutputAnnouncements: Bool {
        batch?.continuationDelegation != nil
    }

    /// Answers without a continuation carry no record and start no response.
    private var answersOnly: Bool {
        batch?.answersOnly == true
    }

    /// One result at a time owns the queue. Plain answers may wait before or after it.
    func mayFollow(_ queue: [RealtimeSocketWrite]) -> Bool {
        answersOnly || queue.allSatisfy { $0.permit?.answersOnly != false }
    }

    var issued = false
    private(set) var continuationObservationRetired = false

    /// A submitted write cannot be recalled; its late callback no longer samples retired work.
    func retireQueueObservation() {
        continuationObservationRetired = true
        ticket?.retire()
        retireBatchIfPresent()
    }

    func retireBatchIfPresent() {
        guard let batch else { return }
        if Thread.isMainThread {
            MainActor.assumeIsolated { batch.retire() }
        } else {
            DispatchQueue.main.async { batch.retire() }
        }
    }

    init(current: @escaping () -> Bool, ticket: LiveNativeResultDispatchAuthority.Ticket? = nil, batch: LiveNativeResultBatch? = nil) {
        self.current = current
        self.ticket = ticket
        self.batch = batch
    }

    /// A failed check is permanent, even if settings later return to the same values.
    func authorizeHandoff() -> Bool {
        guard !retired, current() else { retired = true; return false }
        return !retired
    }

    func submit(_ send: (UUID?) -> Bool) -> Bool {
        if let batch {
            guard Thread.isMainThread else { return false }
            return MainActor.assumeIsolated {
                batch.submit { _, receipt in send(receipt) }
            }
        }
        if let ticket {
            return ticket.submit { _ = send(nil) }
        }
        return send(nil)
    }

    func reportContinuation(if permitted: Bool, since stamp: DispatchTime?, end: DispatchTime?, observe: ((LiveManagedToolLatency, UInt64) -> Void)?) {
        guard permitted, !continuationObservationRetired else { return }
        LiveManagedToolLatency.finish(.continuationSendCallback, since: stamp, observe: observe, at: end)
    }

    static func acceptsReceipt(_ required: Bool, owner: LiveQueuedToolPermit?, final: Bool, succeeded: Bool,
                               currentFrame: @autoclosure () -> Bool) -> Bool
    {
        guard required else { return true }
        guard let owner else { return false }
        return owner.verifyV3Callback(currentFrame: currentFrame(), final: final, succeeded: succeeded)
    }

    func verifyV3Callback(currentFrame: @autoclosure () -> Bool, final: Bool, succeeded: Bool) -> Bool {
        guard let ticket, ticket.requiresWireReceipt else { return true }
        guard currentFrame() else { return false }
        guard succeeded else { ticket.retire(); return true }
        guard authorizeHandoff(), currentFrame(), !final || ticket.acknowledgeWire()
        else { ticket.retire(); return false }
        return currentFrame()
    }

    func settleBatch(_ receipt: UUID, result: Bool) -> Bool {
        guard let batch, Thread.isMainThread else { return false }
        return MainActor.assumeIsolated { batch.complete(receipt, succeeded: result) }
    }

    private func frameCountAllowed(_ count: Int) -> Bool {
        if let batch {
            guard Thread.isMainThread else { return false }
            return MainActor.assumeIsolated { batch.frameCount == count }
        }
        return ticket == nil ? (2 ... 9).contains(count) : count == 2
    }

    private func allows(_ value: String, call: String, index: Int) -> Bool {
        guard let batch else {
            if let digest = ticket?.declaredProjection {
                return Data(SHA256.hash(data: Data(value.utf8))) == digest
            }
            return (ticket?.resultKind ?? .aggregate).allows(value)
        }
        guard Thread.isMainThread else { return false }
        return MainActor.assumeIsolated { batch.matches(call, text: value, at: index) }
    }

    /// Permit only the Live Responses output envelope and a single final continuation, if any.
    /// This is not user approval; the native owner must separately approve these exact bytes.
    func prepare(_ frames: [[String: Any]]) -> [RealtimeSocketWrite]? {
        guard frameCountAllowed(frames.count), authorizeHandoff() else { return nil }
        var calls = Set<String>()
        var events = Set<UUID>()
        var writes: [RealtimeSocketWrite] = []
        for (index, frame) in frames.enumerated() {
            guard let type = frame["type"] as? String,
                  let eventID = frame["event_id"] as? String, let command = UUID(uuidString: eventID),
                  events.insert(command).inserted else { return nil }
            let continues = index == frames.count - 1 && !answersOnly
            if continues {
                guard type == "response.create", frame.count == 2 else { return nil }
            } else {
                guard type == "response.item.create", frame.count == 3,
                      let item = frame["item"] as? [String: Any], item.count == 3,
                      item["type"] as? String == "function_call_output",
                      let call = item["call_id"] as? String, RealtimeVoiceToolLease.validID(call),
                      calls.insert(call).inserted,
                      let value = item["output"] as? String, allows(value, call: call, index: index)
                else { return nil }
            }
            guard let data = try? JSONSerialization.data(withJSONObject: frame),
                  let text = String(data: data, encoding: .utf8) else { return nil }
            writes.append(RealtimeSocketWrite(text: text, isInput: false, permit: self, isFinalContinuation: continues, managedEventID: eventID))
        }
        return writes
    }
}
