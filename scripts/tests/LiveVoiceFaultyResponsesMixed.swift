import Foundation

@MainActor
extension LiveVoiceFaultyResponsesHostRegression {
    /// The app still decides partly wrong typed arguments; its existing answer shares the same correction.
    static func checkMixedPartial(_ arguments: String, partialFirst: Bool) {
        let voice = Voice()
        voice.ask("d1", response: "r1")
        if partialFirst {
            voice.toolCall("d1", "partial", arguments: arguments)
            voice.complete("d1", response: "r1")
            expect(voice.settle(wire("invalid_arguments")), "the app refuses partly wrong typed arguments")
        } else {
            let ids = Fault.many(2).emit(voice, prefix: "multi", echo: false)
            completeFault(voice, response: "r1", echo: false, answerCount: ids.count, continuation: true)
        }
        expect(voice.toolFrames.last == "continue", "first correction uses the one continuation")
        voice.resume("d1", response: "r2")
        let from = voice.toolFrames.count
        if partialFirst {
            let ids = Fault.many(2).emit(voice, prefix: "multi", echo: true)
            completeFault(voice, response: "r2", echo: true, answerCount: ids.count, continuation: false)
            answer(voice, ids: ids, reason: "one_call_at_a_time", from: from, continuation: false)
        } else {
            voice.toolCall("d1", "partial", arguments: arguments, echo: true)
            voice.complete("d1", response: "r2", echo: true)
            _ = voice.settle(wire("invalid_arguments"))
            answer(voice, ids: ["partial"], reason: "invalid_arguments", from: from, continuation: false)
        }
        checkQuietLateCallAcrossMute(voice, echo: true)
        nextQuestion(voice)
    }

    /// The call stays connected through mute; neither a late event before mute nor one that
    /// arrives during it creates an output for a question that already ended quietly.
    static func checkQuietLateCallAcrossMute(_ voice: Voice, echo: Bool) {
        let frames = voice.toolFrames, requests = voice.requested.count
        voice.toolCall("d1", "late-before-mute", echo: echo)
        voice.mute()
        voice.toolCall("d1", "late-during-mute", echo: echo)
        voice.unmute()
        expect(voice.toolFrames == frames && voice.requested.count == requests, "quietly ended fault sends no late output before or during mute")
        remainsConnected(voice)
    }

    static func checkReplayIntegrity() {
        let voice = Voice()
        voice.ask("d1", response: "r1")
        voice.toolCall("d1", "already")
        voice.complete("d1", response: "r1")
        expect(voice.settle(found), "one exact output already left")
        voice.resume("d1", response: "r2")
        voice.toolCall("d1", "already", arguments: #"{"query":"other"}"#, echo: true)
        voice.complete("d1", response: "r2", echo: true)
        expect(!voice.isConnected && voice.toolFrames == ["already: " + found, "continue"], "global reuse cannot send a second result")
        voice.stop()
        let tampered = Voice()
        tampered.ask("d1", response: "r1")
        for query in ["synthetic", "changed"] {
            tampered.wire.deliver(["type": "response.event", "event_id": "same-event", "delegation_id": "d1", "event": ["type": "response.output_item.done", "item": ["type": "function_call", "call_id": "f", "name": Voice.read, "arguments": #"{"query":"\#(query)"}"#]]])
        }
        expect(!tampered.isConnected && tampered.toolFrames.isEmpty, "changed payload under one event ID remains an integrity failure")
        tampered.stop()
    }

    /// Hand the first correction continuation to the wire but leave its real callback held.
    static func heldSuccessorStart() -> (Voice, [String]) {
        let voice = Voice()
        voice.ask("d1", response: "r1")
        let first = Fault.many(2).emit(voice, prefix: "first", echo: false)
        voice.wire.holdsWrites = true
        voice.complete("d1", response: "r1")
        voice.wire.confirmWrites(2)
        let prefix = first.map { "\($0): " + wire("one_call_at_a_time") } + ["continue"]
        expect(voice.toolFrames == prefix, "the first continuation is handed over, with its callback still held")
        voice.resume("d1", response: "r2")
        return (voice, prefix)
    }

    /// The service may deliver its successor while the prior continuation send callback is held.
    /// No early event can execute or escape before the owner receipt; full fault collection follows it.
    static func checkEarlySuccessor(_ count: Int) {
        let (voice, prefix) = heldSuccessorStart()
        let ids = Fault.many(count).emit(voice, prefix: "early", echo: true)
        voice.complete("d1", response: "r2", echo: true)
        expect(!voice.wire.closed && voice.toolFrames == prefix && voice.requested.isEmpty, "early successor remains unexecuted and held until the receipt")
        // Confirm the actual predecessor continuation callback, then each owed output
        // callback. A later question cannot start while any of those writes are unresolved.
        voice.wire.confirmWrites(1)
        voice.wire.confirmWrites(ids.count)
        voice.wire.holdsWrites = false
        answer(voice, ids: ids, reason: "one_call_at_a_time", from: prefix.count, continuation: false)
        nextQuestion(voice)
    }

    /// The shared receipt hold does not grant permission to run or answer more usable IDs.
    static func checkEarlyOverLimit() {
        let (voice, prefix) = heldSuccessorStart()
        _ = Fault.many(65).emit(voice, prefix: "over", echo: true)
        voice.complete("d1", response: "r2", echo: true)
        expect(!voice.wire.closed && voice.toolFrames == prefix && voice.requested.isEmpty, "the unvalidated successor is held without execution")
        voice.wire.confirmWrites(1)
        voice.wire.holdsWrites = false
        expect(!voice.isConnected && voice.toolFrames == prefix && voice.requested.isEmpty, "a response above the 64 usable-ID limit remains terminal after receipt")
        voice.stop()
    }

    /// Increasing the shared lifecycle hold capacity does not increase its raw byte budget.
    static func checkEarlyByteBudget() {
        let (voice, prefix) = heldSuccessorStart()
        voice.toolCall("d1", "large", arguments: #"{"query":""# + String(repeating: "a", count: 70000) + #""}"#, echo: true)
        expect(voice.wire.closed && voice.toolFrames == prefix && voice.requested.isEmpty, "early successor above the existing byte budget is terminal with no output")
        voice.stop()
    }
}
