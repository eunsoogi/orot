import Foundation

/// What an interruption must never do, through the same shipping call and synthetic wire: run or
/// send anything twice, run a call of a question that was left, or guess about a lost receipt.
@MainActor
enum LiveVoiceInterruptionSafeguards {
    static let found = LiveVoiceInterruptedToolsHostRegression.found
    static let interrupted = #"{"reason":"interrupted","status":"not_run"}"#
    private static var failed = 0

    static func failures() -> Int {
        let checks: [(String, @MainActor () -> Void)] = [
            ("a queued result that has not left is cancelled", queuedResult),
            ("a finished response is answered before the app is asked", beforeTheApp),
            ("one question goes on once after speech", oneContinuation),
            ("a late call of a left question is answered once and never runs", lateCalls),
            ("calls that arrive while muted wait for the end of the mute", mutedCalls),
            ("every tool still reaches the app after an interruption", everyTool),
            ("mute lets a result finish that had begun to leave", mutedResult),
            ("two questions wait their turn for one receipt", chainedQuestions),
            ("a lost receipt ends the tools instead of sending again", lostReceipt),
            ("withdrawing the tools drops a waiting question", withdrawn),
        ]
        for (name, check) in checks {
            let before = failed
            check()
            print("\(failed == before ? "PASSED" : "FAILED") \(name)")
        }
        return failed
    }

    private static func expect(_ condition: Bool, _ message: String, _ voice: HostVoiceCall? = nil) {
        guard !condition else { return }
        failed += 1
        print("  expected: \(message); app \(voice?.requested.map { $0["toolCallId"] ?? "" } ?? []) sent \(voice?.toolFrames ?? []) endings \(voice?.endings ?? [])")
    }

    /// The call is alive and a new question can still use a tool and get its result.
    private static func expectNext(_ voice: HostVoiceCall, _ id: String = "n1") {
        expect(voice.isConnected, "the call stays connected", voice)
        voice.ask("next-\(id)", response: "next-response-\(id)")
        voice.toolCall("next-\(id)", id)
        voice.complete("next-\(id)", response: "next-response-\(id)")
        expect(voice.requested.last?["toolCallId"] == id && voice.settle(found) && voice.isConnected, "the next question is answered", voice)
        voice.stop()
    }

    private static func asked(_ calls: Int = 1) -> HostVoiceCall {
        let voice = HostVoiceCall()
        voice.ask("d1", response: "r1")
        for index in 1 ... max(calls, 1) where index <= calls {
            voice.toolCall("d1", "f\(index)")
        }
        return voice
    }

    private static func queuedResult() {
        let interruptions: [(HostVoiceCall) -> Void] = [
            { $0.speak() }, { $0.mute() }, { $0.ask("d2", response: "q1") },
        ]
        for interrupt in interruptions {
            let voice = asked()
            voice.complete("d1", response: "r1")
            // Microphone audio is on the wire, so the result can only wait behind it.
            voice.wire.holdsWrites = true
            _ = voice.isConnected
            expect(!voice.settle(found) && voice.toolFrames.isEmpty, "the result is still queued", voice)
            interrupt(voice)
            voice.wire.releaseWrites()
            HostVoiceWire.drain()
            if voice.call.paused {
                expect(voice.toolFrames.isEmpty, "nothing leaves during the mute", voice)
                voice.unmute()
            }
            expect(voice.toolFrames == ["f1: " + interrupted], "a short status replaces the cancelled result", voice)
            expectNext(voice)
        }
    }

    /// The app is asked one main queue turn after the response is complete.
    private static func beforeTheApp() {
        func deliver(_ voice: HostVoiceCall, _ events: [[String: Any]]) {
            events.forEach(voice.call.receive)
            HostVoiceWire.drain()
        }
        let done: [String: Any] = ["type": "response.event", "event_id": "done", "delegation_id": "d1",
                                   "event": ["type": "response.completed", "response": ["id": "r1", "status": "completed"]]]
        let speech: [String: Any] = ["type": "session.input_transcript.delta", "event_id": "speech", "start_ms": 900, "end_ms": 901, "delta": "synthetic"]
        let question: [String: Any] = ["type": "session.delegation.created", "event_id": "question", "offset_ms": 900,
                                       "delegation": ["type": "delegation", "id": "d2", "target": "responses", "response_id": "q1"]]
        for (event, frames) in [(speech, ["f1: " + interrupted, "continue"]), (question, ["f1: " + interrupted])] {
            let voice = asked()
            deliver(voice, [done, event])
            expect(voice.requested.isEmpty && voice.toolFrames == frames, "the call is answered and does not run", voice)
            expect(voice.isConnected, "the call stays connected", voice)
            voice.stop()
        }
    }

    private static func oneContinuation() {
        let voice = asked()
        voice.speak()
        voice.complete("d1", response: "r1")
        voice.resume("d1", response: "r2")
        voice.toolCall("d1", "f2", HostVoiceCall.save, echo: true)
        voice.speak()
        voice.complete("d1", response: "r2", echo: true)
        expect(voice.toolFrames == ["f1: " + interrupted, "continue", "f2: " + interrupted], "the second answer asks for nothing", voice)
        expect(voice.requested.isEmpty, "neither call runs", voice)
        expectNext(voice)
    }

    private static func lateCalls() {
        let voice = asked(0)
        voice.ask("d2", response: "q1")
        voice.toolCall("d1", "f1", HostVoiceCall.save)
        voice.toolCall("d1", "f1", HostVoiceCall.save)
        voice.complete("d1", response: "r1")
        expect(voice.requested.isEmpty && voice.toolFrames == ["f1: " + interrupted], "one answer and no run", voice)
        // A late answer can stand beside the result of the current question.
        voice.toolCall("d2", "k1")
        voice.complete("d2", response: "q1")
        voice.wire.holdsWrites = true
        _ = voice.settle(found)
        voice.toolCall("d1", "f2")
        voice.wire.releaseWrites()
        HostVoiceWire.drain()
        expect(voice.toolFrames.dropFirst() == ["k1: " + found, "continue", "f2: " + interrupted], "the result keeps its order", voice)
        expectNext(voice)
    }

    private static func mutedCalls() {
        let voice = HostVoiceCall()
        voice.mute()
        voice.ask("d1", response: "r1")
        for index in 1 ... 10 {
            voice.toolCall("d1", "f\(index)")
        }
        expect(voice.toolFrames.isEmpty, "nothing is answered while muted", voice)
        voice.unmute()
        expect(voice.toolFrames == (1 ... 10).map { "f\($0): " + interrupted }, "every call is answered in order after the mute", voice)
        voice.complete("d1", response: "r1")
        expect(voice.requested.isEmpty, "a question opened while muted runs nothing", voice)
        expectNext(voice)
    }

    private static func everyTool() {
        let voice = asked()
        voice.speak()
        let names = LiveCommonToolCatalog.v4.names
        for (index, name) in names.enumerated() {
            voice.ask("t\(index)", response: "tr\(index)")
            voice.toolCall("t\(index)", "tool\(index)", name, arguments: "{}")
            voice.complete("t\(index)", response: "tr\(index)")
            voice.report("not_saved", call: "tool\(index)")
        }
        expect(names.count == 19 && voice.requested.map { $0["name"] ?? "" } == names, "each tool runs once for its own question", voice)
        expectNext(voice)
    }

    private static func mutedResult() {
        let voice = asked()
        voice.complete("d1", response: "r1")
        voice.wire.holdsWrites = true
        _ = voice.settle(found)
        voice.ask("d2", response: "q1") // Waits for the receipt, then the mute discards it.
        voice.toolCall("d2", "k1")
        voice.mute()
        voice.wire.releaseWrites()
        HostVoiceWire.drain()
        expect(voice.toolFrames == ["f1: " + found, "continue"], "the rest of the result leaves once", voice)
        voice.unmute()
        expect(voice.toolFrames.last == "k1: " + interrupted && voice.requested.count == 1, "the waiting question runs nothing", voice)
        expectNext(voice)
    }

    private static func chainedQuestions() {
        let voice = asked(2)
        voice.wire.holdsWrites = true
        voice.complete("d1", response: "r1")
        voice.ask("d2", response: "q1")
        voice.toolCall("d2", "k1")
        voice.toolCall("d2", "k2")
        voice.complete("d2", response: "q1")
        voice.ask("d3", response: "s1")
        voice.toolCall("d3", "m1")
        voice.complete("d3", response: "s1")
        expect(voice.toolFrames.count == 1 && voice.requested.isEmpty, "both questions wait", voice)
        voice.wire.releaseWrites()
        HostVoiceWire.drain()
        expect(voice.toolFrames.filter { $0 == "continue" }.count == 2 && voice.toolFrames.count == 6, "each response is answered in order", voice)
        expect(voice.requested.map { $0["toolCallId"] } == ["m1"] && voice.settle(found), "the last question runs its call once", voice)
        expectNext(voice)
    }

    private static func lostReceipt() {
        // No receipt within the deadline, too many waiting events, or a failed write.
        let losses: [(HostVoiceCall) -> Void] = [
            { _ in RunLoop.main.run(until: Date(timeIntervalSinceNow: 10.5)) },
            { voice in (0 ... LiveInterruptedRounds.heldLimit).forEach { _ in voice.speak() } },
            { $0.wire.releaseWrites(URLError(.networkConnectionLost)) },
        ]
        for lose in losses {
            let voice = asked(2)
            voice.wire.holdsWrites = true
            voice.complete("d1", response: "r1")
            voice.ask("d2", response: "q1")
            voice.toolCall("d2", "k1")
            voice.complete("d2", response: "q1")
            lose(voice)
            HostVoiceWire.drain()
            expect(!voice.isConnected && voice.endings.count == 1, "the call ends once", voice)
            expect(voice.requested.isEmpty && voice.toolFrames.count == 1, "nothing runs and nothing is sent again", voice)
            voice.stop()
        }
    }

    private static func withdrawn() {
        let voice = asked()
        voice.complete("d1", response: "r1")
        voice.wire.holdsWrites = true
        _ = voice.settle(found)
        voice.ask("d2", response: "q1")
        voice.call.retireManagedResponses()
        voice.wire.releaseWrites()
        HostVoiceWire.drain()
        expect(voice.requested.count == 1 && voice.toolFrames.count == 1 && voice.endings.count == 1, "the withdrawal wins", voice)
        voice.stop()
    }
}
