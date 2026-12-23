import Foundation

extension HostVoiceCall {
    /// What JavaScript reports about a save that it could not settle.
    func report(_ status: String, call: String) {
        guard let challenge = requested.last(where: { $0["toolCallId"] == call })?["challengeId"] else { return }
        transport.reportSave(challenge: challenge, status: status)
        HostVoiceWire.drain()
    }
}

/// Every call that was interrupted while the app worked on it gets one short answer that says what
/// happened, through the shipping call and synthetic wire. Only the app's own report decides
/// whether a save was stored.
@MainActor
enum LiveVoiceInterruptedAnswers {
    private static let found = LiveVoiceInterruptedToolsHostRegression.found
    private static let notRun = answer("not_run"), saved = answer("saved"), unknown = answer("unknown")
    private static var failed = 0

    private static let interruptions: [(name: String, run: (HostVoiceCall) -> Void)] = [
        ("speech", { $0.speak() }),
        ("mute", { $0.mute() }),
        ("the next question", { $0.ask("d2", response: "q1") }),
    ]

    static func failures() -> Int {
        let checks: [(String, @MainActor () -> Void)] = [
            ("an interrupted read is answered as not run", reads),
            ("an interrupted save is answered with what the app reports", outcomes),
            ("a result that waits in the queue is replaced by what happened", queuedSave),
            ("answers wait for the end of the mute", quietMute),
            ("a mute keeps every answer that is still in the queue", queuedAnswers),
            ("a result waits until the interrupted save is answered", resultWaits),
            ("a silent app is answered as unknown, once", silentApp),
            ("a tool asked for again starts over", askedAgain),
        ]
        for (name, check) in checks {
            let before = failed
            check()
            print("\(failed == before ? "PASSED" : "FAILED") \(name)")
        }
        return failed
    }

    private static func answer(_ status: String) -> String {
        #"{"reason":"interrupted","status":"\#(status)"}"#
    }

    private static func expect(_ condition: Bool, _ message: String, _ voice: HostVoiceCall) {
        guard !condition else { return }
        failed += 1
        print("  expected: \(message); app \(voice.requested.map { $0["toolCallId"] ?? "" }) sent \(voice.toolFrames) endings \(voice.endings)")
    }

    /// The app works on one call of the first question.
    private static func working(_ tool: String) -> HostVoiceCall {
        let voice = HostVoiceCall()
        voice.ask("d1", response: "r1")
        voice.toolCall("d1", "f1", tool)
        voice.complete("d1", response: "r1")
        return voice
    }

    private static func unmute(_ voice: HostVoiceCall) {
        if voice.call.paused {
            voice.unmute()
        }
    }

    /// The next question gets its result after exactly these answers, and nothing follows late.
    private static func finish(_ voice: HostVoiceCall, _ answers: [String], _ message: String) {
        unmute(voice)
        voice.ask("d3", response: "s1")
        voice.toolCall("d3", "n1")
        voice.complete("d3", response: "s1")
        expect(voice.requested.last?["toolCallId"] == "n1" && voice.settle(found) && voice.isConnected, "\(message): the next question is answered", voice)
        for late in ["saved", "not_saved"] {
            voice.report(late, call: "f1")
        }
        expect(voice.toolFrames == answers + ["n1: " + found, "continue"], "\(message): one answer", voice)
        voice.stop()
    }

    private static func reads() {
        for (name, interrupt) in interruptions {
            let voice = working(HostVoiceCall.read)
            interrupt(voice)
            finish(voice, ["f1: " + notRun], name)
        }
    }

    /// Storage and the interruption can finish in either order, so the report may come first.
    private static func outcomes() {
        let reports = [("saved", saved), ("not_saved", notRun), ("nothing_to_save", notRun), ("unknown", unknown), ("synthetic words", unknown)]
        for (name, interrupt) in interruptions {
            for (status, expected) in reports {
                for early in [true, false] {
                    let voice = working(HostVoiceCall.save)
                    if early {
                        voice.report(status, call: "f1")
                        expect(voice.toolFrames.isEmpty, "a report alone sends nothing", voice)
                    }
                    interrupt(voice)
                    if !early {
                        expect(voice.toolFrames.isEmpty, "no answer guesses the outcome", voice)
                        voice.report(status, call: "f1")
                    }
                    finish(voice, ["f1: " + expected], "\(name), \(status), report \(early ? "before" : "after")")
                }
            }
        }
    }

    private static func queuedSave() {
        for (name, interrupt) in interruptions {
            let voice = working(HostVoiceCall.save)
            hold(voice)
            expect(!voice.settle(#"{"tool":"save-past-health-history","status":"saved"}"#) && voice.toolFrames.isEmpty, "the result is queued", voice)
            interrupt(voice)
            voice.report("saved", call: "f1")
            voice.wire.releaseWrites()
            HostVoiceWire.drain()
            finish(voice, ["f1: " + saved], name)
        }
    }

    private static func quietMute() {
        let pending = HostVoiceCall()
        pending.ask("d1", response: "r1")
        pending.toolCall("d1", "f1")
        let stored = working(HostVoiceCall.save)
        for (voice, expected) in [(pending, notRun), (stored, saved)] {
            voice.mute()
            voice.report("saved", call: "f1")
            expect(voice.toolFrames.isEmpty, "nothing is answered while muted", voice)
            voice.unmute()
            expect(voice.toolFrames == ["f1: " + expected], "the answer follows the mute", voice)
            finish(voice, ["f1: " + expected], "mute")
        }
    }

    /// Earlier audio is still on the wire, so answers queue behind it when the mute arrives. None of
    /// them left yet: they follow the mute, once, and the model is not asked to go on.
    private static func queuedAnswers() {
        let orders: [(name: String, calls: [String], run: (HostVoiceCall) -> Void)] = [
            ("speech while the app works", ["f1"], { $0.complete("d1", response: "r1"); hold($0); $0.speak() }),
            ("speech, then completed", ["f1"], { $0.speak(); hold($0); $0.complete("d1", response: "r1") }),
            ("two calls, completed", ["f1", "f2"], { hold($0); $0.complete("d1", response: "r1") }),
            ("two calls, then the next question", ["f1", "f2"], { hold($0); $0.complete("d1", response: "r1"); $0.ask("d2", response: "q1") }),
        ]
        for (name, calls, run) in orders {
            let voice = HostVoiceCall()
            voice.ask("d1", response: "r1")
            calls.forEach { voice.toolCall("d1", $0) }
            run(voice)
            expect(voice.toolFrames.isEmpty, "\(name): the answer is queued", voice)
            voice.mute()
            voice.wire.releaseWrites()
            HostVoiceWire.drain()
            expect(voice.toolFrames.isEmpty, "\(name): nothing leaves while muted", voice)
            finish(voice, calls.map { "\($0): " + notRun }, name)
        }
        // The first answer is on the wire and cannot be taken back; the second one still waits.
        let voice = HostVoiceCall()
        voice.ask("d1", response: "r1")
        ["f1", "f2"].forEach { voice.toolCall("d1", $0) }
        voice.wire.holdsWrites = true
        voice.ask("d2", response: "q1")
        voice.mute()
        voice.wire.releaseWrites()
        HostVoiceWire.drain()
        expect(voice.toolFrames == ["f1: " + notRun], "only the answer on the wire leaves", voice)
        finish(voice, ["f1: " + notRun, "f2: " + notRun], "one of two on the wire")
    }

    /// Microphone audio stays on the wire, so what follows waits behind it.
    private static func hold(_ voice: HostVoiceCall) {
        voice.wire.holdsWrites = true
        _ = voice.isConnected
    }

    /// The service refuses to go on while a call lacks its output, so the answer has to be first.
    private static func resultWaits() {
        let voice = working(HostVoiceCall.save)
        voice.ask("d2", response: "q1")
        voice.toolCall("d2", "k1")
        voice.complete("d2", response: "q1")
        expect(!voice.settle(found) && voice.toolFrames.isEmpty, "the result waits", voice)
        voice.report("saved", call: "f1")
        expect(voice.toolFrames == ["f1: " + saved, "k1: " + found, "continue"], "the answer goes first", voice)
        voice.stop()
        // A question that is left while its result waits is settled like any other.
        let left = working(HostVoiceCall.save)
        left.ask("d2", response: "q1")
        left.toolCall("d2", "k1")
        left.complete("d2", response: "q1")
        _ = left.settle(found)
        left.speak()
        left.report("saved", call: "f1")
        expect(Set(left.toolFrames) == ["f1: " + saved, "k1: " + notRun] && left.toolFrames.count == 2, "the waiting result is withdrawn", left)
        expect(left.isConnected, "the call stays connected", left)
        left.stop()
    }

    private static func silentApp() {
        let voice = working(HostVoiceCall.save)
        voice.ask("d2", response: "q1")
        voice.toolCall("d2", "k1")
        voice.complete("d2", response: "q1")
        _ = voice.settle(found)
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 5.5))
        HostVoiceWire.drain()
        voice.report("saved", call: "f1")
        expect(voice.toolFrames == ["f1: " + unknown, "k1: " + found, "continue"], "one bounded answer", voice)
        expect(voice.isConnected, "the call stays connected", voice)
        voice.stop()
    }

    /// A repeated request is a new one: the app is asked again and nothing leaves before it settles.
    private static func askedAgain() {
        for tool in [HostVoiceCall.read, HostVoiceCall.save] {
            let voice = HostVoiceCall()
            voice.ask("d1", response: "r1")
            voice.toolCall("d1", "f1", tool)
            voice.speak()
            voice.complete("d1", response: "r1")
            voice.resume("d1", response: "r2")
            voice.toolCall("d1", "f2", tool, echo: true)
            voice.complete("d1", response: "r2", echo: true)
            expect(voice.requested.map { $0["toolCallId"] } == ["f2"] && voice.toolFrames == ["f1: " + notRun, "continue"], "the app decides about the new request", voice)
            voice.speak()
            voice.report("not_saved", call: "f2")
            expect(voice.toolFrames == ["f1: " + notRun, "continue", "f2: " + notRun], "the model does not go on twice", voice)
            voice.ask("d2", response: "q1")
            voice.toolCall("d2", "k1", tool)
            voice.complete("d2", response: "q1")
            expect(voice.requested.map { $0["toolCallId"] } == ["f2", "k1"] && Set(voice.requested.map { $0["challengeId"] }).count == 2, "a later request has its own challenge", voice)
            voice.stop()
        }
    }
}
