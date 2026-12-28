import Foundation

/// Every caption fragment received for one exact call, kept in arrival order.
struct LiveObservedCaptionBuffer {
    struct Owner: Equatable {
        let call: String
        let session: String
        let epoch: UUID
    }

    /// Safety bounds, not expected call sizes. They only keep a malformed event flood from
    /// filling memory or one database row, and match the JavaScript caption parser.
    struct Limits {
        var units = 1_000_000
        var lines = 20000
    }

    private let limits: Limits
    private var owner: Owner?
    private var seen = Set<String>()
    private var lines: [(role: String, text: String)] = []
    private var units = 0
    private(set) var truncated = false

    init(limits: Limits = Limits()) {
        self.limits = limits
    }

    /// Consecutive fragments of one speaker become one line without changing a character.
    /// At a bound the text stops before the whole fragment, and the receipt says so.
    mutating func append(_ event: [String: Any], owner incoming: Owner) {
        guard owner == nil || owner == incoming, !truncated,
              let type = event["type"] as? String,
              let eventID = event["event_id"] as? String, !eventID.isEmpty,
              eventID.utf8.count <= 128, !seen.contains(eventID),
              let delta = event["delta"] as? String, !delta.isEmpty else { return }
        let role: String
        switch type {
        case "session.input_transcript.delta": role = "user"
        case "session.output_transcript.delta": role = "assistant"
        default: return
        }
        let continues = lines.last?.role == role
        guard units + delta.utf16.count <= limits.units, continues || lines.count < limits.lines else {
            truncated = true
            return
        }
        owner = incoming
        seen.insert(eventID)
        units += delta.utf16.count
        if continues {
            lines[lines.count - 1].text += delta
        } else {
            lines.append((role, delta))
        }
    }

    static func acknowledged(_ event: [String: Any], sessionID: String, command: String) -> Bool {
        guard event["type"] as? String == "session.closed",
              let id = event["event_id"] as? String, !id.isEmpty, id.utf8.count <= 128,
              event["client_event_id"] as? String == command,
              event["reason"] as? String == "close_requested",
              let session = event["session"] as? [String: Any] else { return false }
        return session["id"] as? String == sessionID && session["model"] as? String == "gpt-live-1.1"
    }

    mutating func take(_ expected: Owner?) -> [String: Any]? {
        defer { self = Self(limits: limits) }
        guard owner == expected else { return nil }
        return receipt()
    }

    /// The text of a call that is still open, in the shape its close receipt will have.
    func observed(_ call: String) -> [String: Any]? {
        owner?.call == call ? receipt() : nil
    }

    private func receipt() -> [String: Any]? {
        guard let owner,
              lines.contains(where: { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
        else { return nil }
        var result: [String: Any] = [
            "callId": owner.call, "status": "observed_incomplete",
            "lines": lines.enumerated().map { ["order": $0.offset + 1, "role": $0.element.role, "text": $0.element.text] as [String: Any] },
        ]
        if truncated {
            result["truncated"] = true
        }
        return result
    }
}

/// The captions of the current call and, once it ends for any reason, a one-shot receipt for
/// that exact call. Mute, an app switch, a failed connection or a retried stop never lose them.
final class LiveCallCaptions {
    private var current = LiveObservedCaptionBuffer()
    private var display = LiveCaptionDisplay()
    private(set) var closed: Closed?

    final class Closed {
        let owner: LiveObservedCaptionBuffer.Owner
        private var buffer: LiveObservedCaptionBuffer

        fileprivate init(owner: LiveObservedCaptionBuffer.Owner, buffer: LiveObservedCaptionBuffer) {
            self.owner = owner
            self.buffer = buffer
        }

        /// Final fragments can arrive between the close command and its confirmation.
        func append(_ event: [String: Any]) {
            buffer.append(event, owner: owner)
        }

        func take() -> [String: Any]? {
            buffer.take(owner)
        }
    }

    func begin() {
        current = LiveObservedCaptionBuffer(); display = LiveCaptionDisplay(); closed = nil
    }

    func append(_ event: [String: Any], owner: LiveObservedCaptionBuffer.Owner) {
        current.append(event, owner: owner)
    }

    func displayEvent(_ event: [String: Any], owner: LiveObservedCaptionBuffer.Owner) -> [String: Any]? {
        display.append(event, owner: owner)
    }

    /// Past the bound of the stored text nothing more waits, so the screen never holds more than it.
    func holdUntilReturn(_ line: [String: Any]) {
        if !current.truncated {
            display.hold(line)
        }
    }

    func takeHeld() -> [[String: Any]] {
        display.takeHeld()
    }

    /// A stop retried after a failed audio release has no owner left and keeps the first receipt.
    func close(_ owner: LiveObservedCaptionBuffer.Owner?) {
        guard let owner else { return }
        closed = Closed(owner: owner, buffer: current)
        current = LiveObservedCaptionBuffer(); display = LiveCaptionDisplay()
    }

    /// Reading an open call leaves its record, and the receipt of its ending, unchanged.
    func observed(_ call: String) -> [String: Any]? {
        current.observed(call)
    }

    func take(_ call: String) -> [String: Any]? {
        closed?.owner.call == call ? closed?.take() : nil
    }
}

/** Only a rolling, already observed speech display. This state never enters a close receipt. */
private struct LiveCaptionDisplay {
    private var owner: LiveObservedCaptionBuffer.Owner?
    private var seen = [String]()
    private var order = 0
    private var role: String?
    private var text = ""
    /// The newest text of each line that changed while the app was away, in spoken order.
    private var held: [[String: Any]] = []

    /// The mark tells the app that these words are late: they complete the screen and ask for nothing.
    mutating func hold(_ line: [String: Any]) {
        if let last = held.last?["itemId"] as? String, last == line["itemId"] as? String {
            held.removeLast()
        }
        held.append(line.merging(["whileAway": true]) { $1 })
    }

    mutating func takeHeld() -> [[String: Any]] {
        defer { held = [] }
        return held
    }

    mutating func append(_ event: [String: Any], owner incoming: LiveObservedCaptionBuffer.Owner) -> [String: Any]? {
        guard owner == nil || owner == incoming,
              let eventID = event["event_id"] as? String, !eventID.isEmpty, eventID.utf8.count <= 128,
              !seen.contains(eventID), let delta = event["delta"] as? String, !delta.isEmpty,
              delta.utf16.count <= 2000 else { return nil }
        let speaker: String
        switch event["type"] as? String {
        case "session.input_transcript.delta": speaker = "user"
        case "session.output_transcript.delta": speaker = "assistant"
        default: return nil
        }
        if role != speaker || text.utf16.count + delta.utf16.count > 2000 {
            guard !delta.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            order += 1
            role = speaker
            text = ""
        }
        owner = incoming
        if seen.count == 128 {
            seen.removeFirst()
        }
        seen.append(eventID)
        text += delta
        return ["callId": incoming.call, "itemId": "observed-\(order)", "role": speaker, "text": text]
    }
}
