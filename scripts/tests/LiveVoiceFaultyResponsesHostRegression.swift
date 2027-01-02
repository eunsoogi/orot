import Foundation

/// Shipping call, transport and socket queue with synthetic protocol events only.
@main
@MainActor
struct LiveVoiceFaultyResponsesHostRegression {
    typealias Voice = HostVoiceCall
    static let found = #"{"tool":"local-personal-records","items":[],"complete":true}"#
    static let args = #"{"query":"synthetic"}"#

    enum Fault {
        case call(String, String, String)
        case repeatedID
        case many(Int)

        var reason: String {
            switch self {
            case let .call(_, _, reason): reason
            case .repeatedID: "conflicting_call_id"
            case .many: "one_call_at_a_time"
            }
        }

        @MainActor
        func emit(_ voice: Voice, prefix: String, echo: Bool) -> [String] {
            switch self {
            case let .call(name, arguments, _):
                voice.toolCall("d1", prefix, name, arguments: arguments, echo: echo)
                return [prefix]
            case .repeatedID:
                voice.toolCall("d1", prefix, arguments: args, echo: echo)
                voice.toolCall("d1", prefix, arguments: #"{"query":"other"}"#, echo: echo)
                return [prefix]
            case let .many(count):
                return (1 ... count).map { index in
                    let id = "\(prefix)-\(index)"
                    voice.toolCall("d1", id, echo: echo)
                    return id
                }
            }
        }
    }

    static func wire(_ reason: String) -> String {
        #"{"reason":"\#(reason)","status":"not_run"}"#
    }

    static func expect(_ condition: Bool, _ message: String) {
        guard !condition else { return }
        print("FAILED: \(message)")
        exit(1)
    }

    static func remainsConnected(_ voice: Voice) {
        expect(voice.isConnected && voice.endings.isEmpty, "the call and microphone remain connected")
        expect(!voice.emitted.contains("VoiceRealtimeInterrupted"), "no new interruption notice")
    }

    static func nextQuestion(_ voice: Voice) {
        voice.speak()
        voice.ask("d2", response: "next")
        voice.toolCall("d2", "next")
        voice.complete("d2", response: "next")
        expect(voice.requested.last?["toolCallId"] == "next", "the next question uses the usual tool admission")
        expect(voice.settle(found), "the next question's ordinary result settles")
        expect(voice.toolFrames.suffix(2) == ["next: " + found, "continue"], "only the next question's result and continuation")
        remainsConnected(voice)
        voice.stop()
    }

    static func answer(_ voice: Voice, ids: [String], reason: String, from: Int, continuation: Bool) {
        let expected = ids.map { "\($0): " + wire(reason) } + (continuation ? ["continue"] : [])
        expect(Array(voice.toolFrames.dropFirst(from)) == expected, "one fixed non-data result for each ID, with the expected continuation only")
        remainsConnected(voice)
    }

    /// A synthetic batch has not finished until each actual socket callback is confirmed;
    /// a fixed queue drain is not a receipt for a larger batch.
    static func completeFault(_ voice: Voice, response: String, echo: Bool, answerCount: Int, continuation: Bool) {
        voice.wire.holdsWrites = true
        voice.complete("d1", response: response, echo: echo)
        voice.wire.confirmWrites(answerCount)
        if continuation {
            voice.wire.confirmWrites(1)
        }
        voice.wire.holdsWrites = false
    }

    /// The faulty response can include a valid call, or follow an ordinary valid tool result.
    static func checkCorrection(_ fault: Fault, before: Bool, prior: Bool) {
        let voice = Voice()
        voice.ask("d1", response: "r1")
        var response = "r1"
        if prior {
            voice.toolCall("d1", "prior")
            voice.complete("d1", response: response)
            expect(voice.settle(found), "an earlier ordinary result settles")
            response = "r2"
            voice.resume("d1", response: response)
        }
        let from = voice.toolFrames.count, ran = voice.requested.count
        var ids: [String] = []
        if before {
            voice.toolCall("d1", "valid", echo: prior)
            ids.append("valid")
        }
        ids += fault.emit(voice, prefix: "f", echo: prior)
        expect(voice.toolFrames.count == from && voice.requested.count == ran, "nothing runs or leaves before the owned terminal")
        completeFault(voice, response: response, echo: prior, answerCount: ids.count, continuation: true)
        expect(voice.requested.count == ran, "no call in a faulty completed response reaches the app")
        answer(voice, ids: ids, reason: fault.reason, from: from, continuation: true)
        voice.resume("d1", response: "corrected")
        voice.toolCall("d1", "corrected", Voice.save, echo: true)
        voice.complete("d1", response: "corrected", echo: true)
        expect(voice.requested.last?["name"] == Voice.save, "corrected save still uses the app's usual confirmation path")
        expect(voice.settle(#"{"tool":"change-memories-and-records","status":"not_saved"}"#), "ordinary app-owned save outcome settles")
        voice.resume("d1", response: "done")
        voice.complete("d1", response: "done", echo: true)
        nextQuestion(voice)
    }

    /// A response after the one automatic not-run continuation still gets results, never another continuation.
    static func checkRepeated(_ fault: Fault, first: Fault = .many(2)) {
        let voice = Voice()
        voice.ask("d1", response: "r1")
        let firstIDs = first.emit(voice, prefix: "first", echo: false)
        completeFault(voice, response: "r1", echo: false, answerCount: firstIDs.count, continuation: true)
        answer(voice, ids: firstIDs, reason: first.reason, from: 0, continuation: true)
        voice.resume("d1", response: "r2")
        let from = voice.toolFrames.count
        let ids = fault.emit(voice, prefix: "second", echo: true)
        completeFault(voice, response: "r2", echo: true, answerCount: ids.count, continuation: false)
        expect(voice.requested.isEmpty, "the repeated faulty response also runs nothing")
        answer(voice, ids: ids, reason: fault.reason, from: from, continuation: false)
        checkQuietLateCallAcrossMute(voice, echo: true)
        nextQuestion(voice)
    }

    static func checkUnfinished(_ status: String, withCall: Bool, prior: Bool) {
        let voice = Voice()
        voice.ask("d1", response: "r1")
        var response = "r1"
        if prior {
            voice.toolCall("d1", "earlier")
            voice.complete("d1", response: response)
            expect(voice.settle(found), "earlier ordinary result")
            response = "r2"
            voice.resume("d1", response: response)
        }
        let frames = voice.toolFrames, ran = voice.requested.count
        if withCall {
            voice.toolCall("d1", "unfinished", echo: prior)
        }
        voice.nested("d1", ["type": "response.\(status)", "response": ["id": response, "status": status]], echo: prior)
        voice.toolCall("d1", "late", echo: prior)
        voice.complete("d1", response: response, echo: prior)
        expect(voice.toolFrames == frames && voice.requested.count == ran, "unfinished question and its late events send and run nothing")
        remainsConnected(voice)
        checkQuietLateCallAcrossMute(voice, echo: prior)
        nextQuestion(voice)
    }

    /// Limits explicitly outside the selected protocol: no usable ID, another call kind, over 64.
    static func checkKnownLimits() {
        let excluded: [[String: Any]] = [
            ["type": "custom_tool_call", "call_id": "f", "name": Voice.read, "input": "synthetic"],
            ["type": "function_call", "name": Voice.read, "arguments": args],
            ["type": "function_call", "call_id": "", "name": Voice.read, "arguments": args],
        ]
        for item in excluded {
            let voice = Voice()
            voice.ask("d1", response: "r1")
            voice.nested("d1", ["type": "response.output_item.done", "item": item])
            voice.complete("d1", response: "r1")
            expect(!voice.isConnected && voice.requested.isEmpty && voice.toolFrames.isEmpty, "known excluded malformed protocol retains the existing terminal behavior")
            voice.stop()
        }
        let over = Voice()
        over.ask("d1", response: "r1")
        _ = Fault.many(65).emit(over, prefix: "over", echo: false)
        over.complete("d1", response: "r1")
        expect(!over.isConnected && over.toolFrames.isEmpty && over.requested.isEmpty, "known excluded response above 64 calls retains terminal behavior")
        over.stop()
        let service = Voice()
        service.wire.deliver(["type": "error", "event_id": service.event(), "error": ["type": "invalid_request_error", "code": "function_call_outputs_required", "message": "synthetic"]])
        expect(service.endings == ["live_server_error"] && !service.isConnected, "a real service error remains terminal")
        service.stop()
    }

    static func main() {
        setvbuf(stdout, nil, _IOLBF, 0)
        let faults: [Fault] = [
            .call("not-offered", args, "tool_not_offered"),
            .call(Voice.read, #"{"query":"#, "invalid_arguments"),
            .call(Voice.read, "", "invalid_arguments"),
            .call(Voice.read, "[]", "invalid_arguments"),
            .call(Voice.read, #"{"query":"synthetic","other":1}"#, "invalid_arguments"),
            .call(Voice.read, #"{"query":""# + String(repeating: "a", count: 70000) + #""}"#, "invalid_arguments"),
            .repeatedID, .many(9), .many(64),
        ]
        for fault in faults {
            checkCorrection(fault, before: false, prior: false)
            if case .many(64) = fault {} else {
                checkCorrection(fault, before: true, prior: false)
            }
            checkCorrection(fault, before: false, prior: true)
            checkRepeated(fault)
        }
        checkRepeated(.many(2), first: .repeatedID)
        for status in ["incomplete", "failed"] {
            for withCall in [false, true] {
                for prior in [false, true] {
                    checkUnfinished(status, withCall: withCall, prior: prior)
                }
            }
        }
        checkKnownLimits()
        checkReplayIntegrity()
        for count in [9, 64] {
            checkEarlySuccessor(count)
        }
        checkEarlyOverLimit()
        checkEarlyByteBudget()
        for arguments in ["{}", #"{"query":5}"#] {
            checkMixedPartial(arguments, partialFirst: true)
            checkMixedPartial(arguments, partialFirst: false)
        }
        print("live voice faulty responses: passed")
    }
}
